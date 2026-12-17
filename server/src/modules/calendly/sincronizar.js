// Sincronização com o Calendly: busca as reuniões recentes e futuras, liga cada uma a um lead
// (criando o lead se preciso), avança o lead para "Reunião agendada" e registra cancelamentos.
import { get, all, tx, run, agora } from '../../db.js';
import { ambienteAtual, ambientePrincipal, ambienteParaGravar, semAmbiente, estadoPorAmbiente, nomeDoAmbiente } from '../../ambiente.js';
import { variantesTelefone } from '../../util.js';
import { avisarConflito } from '../ambientes/avisos.js';
import { registrarEvento } from '../../events.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { normalizarTelefone, normalizarEmail, texto } from '../../util.js';
import { criarLead, atualizarEntrada, encontrarExistente, encontrarPorRespostaYay, avancarEtapa, vincularConversasExistentes, sairDoNoShow } from '../leads/service.js';
import { chamar, listarTudo } from './cliente.js';
import { tokenCalendly } from './token.js';
import { avisarGancho } from '../../ganchos.js';

const DIAS_PARA_TRAS = 7;
// Primeira sincronização (ou "buscar reuniões antigas"): olha mais para trás para que quem agendou
// antes de o CRM estar ligado ao Calendly não apareça como "não agendou".
const DIAS_PRIMEIRA_CARGA = 90;
const DIAS_MAXIMO = 365;
const RE_TELEFONE = /telefone|whats|celular|fone|phone|contato/i;
// O botão da tela final do Yay! Forms manda o ID da resposta no link do Calendly como utm_term
const RE_ID_RESPOSTA = /^[A-Za-z0-9_-]{8,64}$/;

// Etapa marcada como "reuniões do Calendly" no editor de etapas
function etapaReuniao() {
  return get("SELECT id FROM stages WHERE role = 'reuniao' AND kind = 'open' AND amb_ok(ambiente_id) LIMIT 1")?.id || null;
}

// O contato existe como lead em OUTRO ambiente? (para avisar: "agendou com X, mas está no ambiente de Y")
function emOutrosAmbientes(convidado) {
  if (!convidado || (!convidado.phone && !convidado.email)) return [];
  const conds = [];
  const params = [];
  const v = variantesTelefone(convidado.phone);
  if (v.length) { conds.push(`phone IN (${v.map(() => '?').join(',')})`); params.push(...v); }
  if (convidado.email) { conds.push('lower(email) = ?'); params.push(String(convidado.email).toLowerCase()); }
  const daqui = ambienteAtual();
  return semAmbiente(() => all(`SELECT id, ambiente_id FROM leads WHERE (${conds.join(' OR ')}) ORDER BY created_at DESC LIMIT 10`, params))
    .filter((l) => (l.ambiente_id ?? ambientePrincipal()) !== daqui);
}

export function dadosDoConvidado(convidados) {
  const c = convidados.find((x) => x.status === 'active') || convidados[0];
  if (!c) return null;
  const respostas = (c.questions_and_answers || []).map((q) => ({ pergunta: q.question, resposta: q.answer }));
  const respTelefone = respostas.find((r) => RE_TELEFONE.test(r.pergunta || '') && /\d{8,}/.test(String(r.resposta || '').replace(/\D/g, '')));
  return {
    name: texto(c.name, 200),
    email: normalizarEmail(c.email),
    phone: normalizarTelefone(c.text_reminder_number || respTelefone?.resposta),
    respostas,
    utm: Object.fromEntries(Object.entries(c.tracking || {}).filter(([k, v]) => /^utm_/.test(k) && v)),
    respostaId: RE_ID_RESPOSTA.test(String(c.tracking?.utm_term || '').trim()) ? String(c.tracking.utm_term).trim() : null,
    agendadoEm: c.created_at || null,
  };
}

export function aplicarEvento(ev, convidado) {
  return tx(() => {
    const anterior = get('SELECT * FROM calendly_events WHERE uri = ?', [ev.uri]);
    // Reunião já ligada a um lead continua com ele (mesmo que o lead tenha sido transferido para outro ambiente)
    let leadId = anterior?.lead_id && get('SELECT id FROM leads WHERE id = ?', [anterior.lead_id]) ? anterior.lead_id : null;
    let novoLead = false;
    let conflito = null;

    // 1º o ID da resposta do Yay! Forms (exato), 2º telefone ou e-mail. Se o ID aponta para outro lead diferente do
    // já ligado (ex.: um lead criado só pelo Calendly), a reunião passa para o lead do formulário.
    const pelaResposta = convidado?.respostaId ? encontrarPorRespostaYay(convidado.respostaId) : null;
    let religado = false;
    if (pelaResposta && pelaResposta !== leadId) {
      leadId = pelaResposta;
      religado = true;
      const telefone = get('SELECT phone FROM leads WHERE id = ?', [leadId])?.phone;
      run('UPDATE leads SET phone = COALESCE(phone, ?), email = COALESCE(email, ?) WHERE id = ?', [convidado.phone, convidado.email, leadId]);
      const telefoneFinal = telefone || convidado.phone;
      if (telefoneFinal) vincularConversasExistentes(leadId, telefoneFinal);
    }

    if (!leadId && convidado) {
      leadId = encontrarExistente({ phone: convidado.phone, email: convidado.email });
      if (!leadId) {
        // Ambientes: o lead pode existir em outro ambiente (ex.: distribuído para o Rodrigo e agendou no Calendly do
        // Marcelo). A reunião fica no ambiente do dono do Calendly, num cartão aqui, e todo mundo é avisado — o CRM
        // nunca muda o lead de ambiente sozinho.
        const outros = emOutrosAmbientes(convidado);
        if (outros.length) conflito = outros;
        leadId = criarLead({
          name: convidado.name,
          phone: convidado.phone,
          email: convidado.email,
          source: 'calendly',
          extra: { formulario: ev.name, respostas: convidado.respostas, utm: convidado.utm },
        });
        novoLead = true;
      } else {
        run('UPDATE leads SET name = COALESCE(name, ?), phone = COALESCE(phone, ?), email = COALESCE(email, ?) WHERE id = ?', [
          convidado.name, convidado.phone, convidado.email, leadId,
        ]);
        const telefone = get('SELECT phone FROM leads WHERE id = ?', [leadId])?.phone;
        if (telefone) vincularConversasExistentes(leadId, telefone);
      }
    }

    const dadosEvento = { evento: ev.name, inicio: ev.start_time, link: ev.location?.join_url || null };
    let agendou = false;
    // Lead em no-show que marcou (ou remarcou) uma reunião para depois da que perdeu: sai do no-show e volta para as reuniões
    let sairNoShow = false;
    if (leadId) {
      const noShow = get('SELECT noshow_since FROM leads WHERE id = ?', [leadId])?.noshow_since;
      const depoisDoNoShow = noShow && ev.status === 'active' && Date.parse(ev.start_time) > Date.parse(noShow);
      if ((!anterior || religado) && ev.status === 'active') {
        agendou = true;
        registrarEvento({ leadId, type: 'meeting_scheduled', data: dadosEvento });
        const etapa = etapaReuniao();
        if (depoisDoNoShow) sairNoShow = true;
        else if (etapa) avancarEtapa(leadId, etapa);
      } else if (anterior && anterior.status === 'active' && ev.status === 'canceled') {
        registrarEvento({ leadId, type: 'meeting_canceled', data: { ...dadosEvento, motivo: ev.cancellation?.reason || null } });
      } else if (anterior && ev.status === 'active' && anterior.start_time !== ev.start_time) {
        registrarEvento({ leadId, type: 'meeting_rescheduled', data: { ...dadosEvento, antes: anterior.start_time } });
        if (depoisDoNoShow) sairNoShow = true;
      }
    }

    run(
      `INSERT INTO calendly_events (uri, lead_id, event_name, start_time, end_time, status, join_url,
                                    invitee_name, invitee_email, invitee_phone, remote_updated_at, updated_at,
                                    booked_at, yay_response_id, ambiente_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uri) DO UPDATE SET
         lead_id = excluded.lead_id, event_name = excluded.event_name, start_time = excluded.start_time,
         end_time = excluded.end_time, status = excluded.status, join_url = excluded.join_url,
         invitee_name = excluded.invitee_name, invitee_email = excluded.invitee_email,
         invitee_phone = excluded.invitee_phone, remote_updated_at = excluded.remote_updated_at, updated_at = excluded.updated_at,
         booked_at = COALESCE(excluded.booked_at, calendly_events.booked_at),
         yay_response_id = COALESCE(excluded.yay_response_id, calendly_events.yay_response_id)`,
      [
        ev.uri, leadId, ev.name, ev.start_time, ev.end_time, ev.status, ev.location?.join_url || null,
        convidado?.name || null, convidado?.email || null, convidado?.phone || null, ev.updated_at || null, agora(),
        convidado?.agendadoEm || ev.created_at || null, convidado?.respostaId || null, ambienteParaGravar(),
      ]
    );
    if (leadId) atualizarEntrada(leadId); // lead do Calendly: entrou quando agendou, não quando foi importado
    if (conflito && leadId) {
      registrarEvento({
        leadId, type: 'ambiente_conflito',
        data: { evento: ev.name, inicio: ev.start_time, outros: conflito.map((o) => ({ lead_id: o.id, ambiente_id: o.ambiente_id, ambiente: nomeDoAmbiente(o.ambiente_id) })) },
      });
    }
    if (sairNoShow) {
      // Reunião remarcada no mesmo evento: deixa de ser a reunião perdida
      run('UPDATE calendly_events SET no_show = 0 WHERE uri = ?', [ev.uri]);
      sairDoNoShow(leadId, { motivo: 'reagendou', etapaReuniaoId: etapaReuniao(), dados: { inicio: ev.start_time } });
    }
    return { novo: !anterior, novoLead, religado, leadId, agendou, conflito };
  });
}

// Cada ambiente sincroniza o Calendly dele
const RODANDO = estadoPorAmbiente(false);
const EM_ANDAMENTO = estadoPorAmbiente(null);

/**
 * Sincroniza só se a última sincronização tiver mais de maxIdadeMs (ou espera a que já está rodando). Usado pela IA logo
 * antes da 1ª mensagem a quem veio do formulário, para não dizer "você não agendou" a quem acabou de agendar.
 */
export async function sincronizarSeAntigo({ maxIdadeMs = 60 * 1000 } = {}) {
  if (!tokenCalendly()) return { sem_token: true };
  if (EM_ANDAMENTO.get()) return EM_ANDAMENTO.get();
  const ultima = new Date(lerEstado('calendly').ultima_sincronizacao || 0).getTime();
  if (Date.now() - ultima < maxIdadeMs) return { recente: true };
  return sincronizarCalendly();
}

// dias: quantos dias para trás buscar (omitido = 7, ou 90 na primeira sincronização)
export function sincronizarCalendly(opcoes = {}) {
  if (RODANDO.get()) return Promise.resolve({ ignorado: true });
  return EM_ANDAMENTO.set(sincronizar(opcoes).finally(() => { EM_ANDAMENTO.set(null); }));
}

async function sincronizar({ dias } = {}) {
  RODANDO.set(true);
  const inicio = Date.now();
  try {
    let estado = lerEstado('calendly');
    if (!estado.usuario_uri) {
      const eu = (await chamar('/users/me')).resource;
      estado = salvarEstado('calendly', { usuario_uri: eu.uri, usuario_nome: eu.name, usuario_email: eu.email });
    }

    const pedido = Number(dias);
    const forcar = Number.isFinite(pedido) && pedido > 0; // "buscar reuniões antigas": reavalia tudo, inclusive o que já estava salvo
    const diasBusca = Number.isFinite(pedido) && pedido > 0
      ? Math.min(Math.floor(pedido), DIAS_MAXIMO)
      : estado.ultima_sincronizacao ? DIAS_PARA_TRAS : DIAS_PRIMEIRA_CARGA;
    const desde = new Date(Date.now() - diasBusca * 24 * 3600 * 1000).toISOString();
    // Uma carga longa pode ter muitas páginas; a sincronização normal continua com o limite de 10
    const eventos = await listarTudo(
      '/scheduled_events',
      { user: estado.usuario_uri, min_start_time: desde, sort: 'start_time:asc' },
      diasBusca > DIAS_PARA_TRAS ? 50 : 10
    );

    let novos = 0;
    let atualizados = 0;
    let leadsCriados = 0;
    let religados = 0;
    for (const ev of eventos) {
      const salvo = get('SELECT remote_updated_at, status FROM calendly_events WHERE uri = ?', [ev.uri]);
      if (!forcar && salvo && salvo.remote_updated_at === ev.updated_at && salvo.status === ev.status) continue;
      const convidados = await listarTudo(`${ev.uri}/invitees`, {}, 2);
      const r = aplicarEvento(ev, dadosDoConvidado(convidados));
      // Reunião nova ligada a um lead: a IA que esperava para a 1ª mensagem chama já sabendo da reunião
      // e os celulares com o app instalado recebem a notificação
      if (r.agendou && r.leadId) avisarGancho('calendly:agendou', { leadId: r.leadId, uri: ev.uri, inicio: ev.start_time });
      if (r.conflito) avisarConflito({ leadId: r.leadId, ev, outros: r.conflito });
      if (r.novo) novos++; else if (r.religado) religados++; else atualizados++;
      if (r.novoLead) leadsCriados++;
    }

    const resumo = { novos, atualizados, religados, leads_criados: leadsCriados, analisados: eventos.length, dias: diasBusca };
    salvarEstado('calendly', { ultima_sincronizacao: agora(), ultimo_erro: null, ultimo_resumo: resumo, duracao_ms: Date.now() - inicio });
    if (novos || atualizados || religados) console.log(`[calendly] ${novos} reunião(ões) nova(s), ${atualizados} atualizada(s), ${religados} ligada(s) pelo ID do formulário, ${leadsCriados} lead(s) criado(s)`);
    return resumo;
  } catch (err) {
    salvarEstado('calendly', { ultimo_erro: err.message, ultima_tentativa: agora() });
    if (err.status === 401) salvarEstado('calendly', { usuario_uri: null });
    console.error('[calendly] erro na sincronização:', err.message);
    throw err;
  } finally {
    RODANDO.set(false);
  }
}
