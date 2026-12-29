// Módulo Yay! Forms: recebe o webhook de cada resposta e cria (ou atualiza) o lead.
// URL para colar no Yay! Forms: <PUBLIC_URL>/webhooks/yayforms/<YAYFORMS_WEBHOOK_TOKEN>  (formato V2)
import { Router } from 'express';
import crypto from 'node:crypto';
import { get, all, run, tx, agora } from '../../db.js';
import { config } from '../../config.js';
import { registrarEvento, lerJson } from '../../events.js';
import { exigirLogin, exigirAdmin } from '../auth/middleware.js';
import { criarLead, atualizarEntrada, encontrarExistente, vincularConversasExistentes } from '../leads/service.js';
import { leadSoDoCalendly, passarReunioes } from '../calendly/duplicados.js';
import { registrarReserva, recuperarReservasAntigas } from '../reunioes/reservas.js';
import { interpretarPayload, extrairInicio, extrairSituacao, extrairLocalizacao } from './parser.js';
import { idValido, iguaisSeguro } from '../../util.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { aoReceberLeadYay } from '../disparos/servico.js';
import { avisarGancho } from '../../ganchos.js';
import { noAmbiente, semAmbiente, ambientePrincipal, nomeDoAmbiente } from '../../ambiente.js';
import { decidirDestino } from '../ambientes/distribuicao.js';
import { aoReservar, conferirReservas, statusDasReunioes, voltaDoRelogio } from './agendamentos.js';
import {
  opcoesDoParser, prepararCatalogo, conhecerFormulario, aplicarNomes, sincronizar, conectarComToken, removerToken,
  montarStatus, infoFormulario, tokenYay, esquecerCache,
} from './catalogo.js';

// ---- Segredos de assinatura ----
// Cada webhook criado no Yay! Forms ganha um "Secret" próprio. O CRM guarda vários (tela Equipe e integrações)
// e aceita o webhook se a assinatura bater com QUALQUER um deles. Sem nenhum segredo cadastrado, aceita tudo
// (a URL já tem um token secreto). O YAYFORMS_WEBHOOK_SECRET do .env continua valendo, como mais um da lista.
function segredosCadastrados() {
  const lista = Array.isArray(lerEstado('yayforms').segredos) ? lerEstado('yayforms').segredos : [];
  const env = config.yayforms.secret ? [{ id: 'env', nome: 'Definido no .env', segredo: config.yayforms.secret, fixo: true }] : [];
  return [...env, ...lista];
}

function mascarar(segredo) {
  const s = String(segredo);
  return s.length <= 4 ? '••••' : `••••${s.slice(-4)}`;
}

// Devolve { ok, segredoId }. Aceita qualquer cabeçalho com "signature" no nome, em hex ou base64, com ou sem "sha256=".
function conferirAssinatura(req) {
  const segredos = segredosCadastrados();
  if (!segredos.length) return { ok: true, segredoId: null };
  const assinaturas = Object.entries(req.headers)
    .filter(([nome]) => nome.toLowerCase().includes('signature'))
    .map(([, valor]) => String(valor).trim().replace(/^sha256=/i, ''));
  if (!assinaturas.length) return { ok: false, segredoId: null };
  const corpo = req.rawBody || Buffer.alloc(0);
  for (const s of segredos) {
    const digest = crypto.createHmac('sha256', s.segredo).update(corpo).digest();
    const hex = digest.toString('hex');
    const base64 = digest.toString('base64');
    if (assinaturas.some((v) => iguaisSeguro(v.toLowerCase(), hex) || iguaisSeguro(v, base64))) return { ok: true, segredoId: s.id };
  }
  return { ok: false, segredoId: null };
}

function marcarUso(segredoId) {
  if (!segredoId || segredoId === 'env') return;
  const lista = (lerEstado('yayforms').segredos || []).map((s) => (s.id === segredoId ? { ...s, ultimo_uso: agora() } : s));
  salvarEstado('yayforms', { segredos: lista });
}

function lerDados(body) {
  return interpretarPayload(body, opcoesDoParser());
}

function detalhesDe(dados) {
  return {
    formulario: dados.formulario,
    form_id: dados.formId,
    resposta_id: dados.respostaId,
    respostas: dados.respostas,
    utm: dados.utm,
    variaveis: dados.variaveis,
    analise_ia: dados.analiseIa,
    iniciado_em: dados.iniciadoEm,
    campo_inicio: dados.campoInicio,
    parcial: !dados.completo,
    sinal_parcial: dados.sinalSituacao,
  };
}

// Respostas da mesma resposta do Yay! Forms (parcial → completa): fica a ordem da mais nova, valores novos
// substituem os antigos e perguntas que só existiam na anterior continuam no fim.
function juntarRespostas(antigas, novas) {
  const chave = (r) => r.id || r.pergunta;
  const vistas = new Set((novas || []).map(chave));
  return [...(novas || []), ...(antigas || []).filter((r) => !vistas.has(chave(r)))];
}

// A resposta nova traz algo que a anterior (mesmo ID) não tinha? (terminou o formulário ou respondeu mais perguntas)
function trouxeNovidade(antes, depois) {
  if (!antes.completo && depois.completo) return true;
  return depois.respostas.some((r) => !antes.respostas.some((a) => a.id === r.id && a.resposta === r.resposta));
}

// Grava no lead as respostas do formulário. "mesmaResposta" = parcial e completa da mesma resposta do Yay! Forms
// (junta as respostas); senão, troca os dados do formulário pelos da resposta nova. Nunca volta de completo para parcial.
function gravarFormularioNoLead(leadId, dados, { mesmaResposta }) {
  const linha = get('SELECT extra, phone FROM leads WHERE id = ?', [leadId]);
  if (!linha) return;
  const extra = lerJson(linha.extra) || {};
  const novo = {
    ...extra,
    ...detalhesDe(dados),
    respostas: mesmaResposta ? juntarRespostas(extra.respostas, dados.respostas) : dados.respostas,
    formulario: dados.formulario || extra.formulario || null,
    utm: mesmaResposta ? { ...(extra.utm || {}), ...dados.utm } : dados.utm,
    variaveis: mesmaResposta ? { ...(extra.variaveis || {}), ...dados.variaveis } : dados.variaveis,
    analise_ia: dados.analiseIa || (mesmaResposta ? extra.analise_ia : null) || null,
    iniciado_em: extra.iniciado_em || dados.iniciadoEm,
    campo_inicio: extra.campo_inicio || dados.campoInicio,
    parcial: mesmaResposta ? Boolean(extra.parcial) && !dados.completo : !dados.completo,
    localizacao: dados.localizacao || extra.localizacao || null, // webhook sem localização não apaga a que já existia
  };
  run(
    `UPDATE leads SET extra = ?,
       name = COALESCE(name, ?), phone = COALESCE(phone, ?), email = COALESCE(email, ?),
       form_started_at = COALESCE(form_started_at, ?), updated_at = ?
     WHERE id = ?`,
    [JSON.stringify(novo), dados.name, dados.phone, dados.email, dados.iniciadoEm, agora(), leadId]
  );
  atualizarEntrada(leadId);
  // Lead que chegou sem telefone (resposta parcial) e agora ganhou um: liga as conversas de WhatsApp
  if (!linha.phone && dados.phone) vincularConversasExistentes(leadId, dados.phone);
  return { eraParcial: Boolean(extra.parcial), ficouParcial: novo.parcial };
}

// A localização fica só no lead (não se repete em cada evento do histórico)
function gravarLocalizacao(leadId, localizacao) {
  run("UPDATE leads SET extra = json_set(COALESCE(extra, '{}'), '$.localizacao', json(?)) WHERE id = ?", [JSON.stringify(localizacao), leadId]);
}

// Cartão criado pela reunião do Calendly que agora recebeu o formulário: passa a ser um lead do formulário
function completarLeadDoCalendly(leadId, dados) {
  const { name, extra } = get('SELECT name, extra FROM leads WHERE id = ?', [leadId]);
  const antes = lerJson(extra) || {};
  gravarFormularioNoLead(leadId, dados, { mesmaResposta: false });
  // O telefone do formulário é o WhatsApp; o do Calendly é só o do lembrete por SMS
  run(
    `UPDATE leads SET source = 'yayforms', phone = COALESCE(?, phone),
       extra = json_set(extra, '$.calendly', json(?), '$.parcial', json(?)) WHERE id = ?`,
    [dados.phone, JSON.stringify({ evento: antes.formulario || null, nome: name || null, respostas: antes.respostas || [] }), JSON.stringify(!dados.completo), leadId]
  );
  if (dados.phone) vincularConversasExistentes(leadId, dados.phone);
  atualizarEntrada(leadId);
  registrarEvento({ leadId, type: dados.completo ? 'form_submitted' : 'form_partial', data: detalhesDe(dados) });
}

function processar(body) {
  const dados = lerDados(body);
  const detalhes = detalhesDe(dados);

  return tx(() => {
    const existente = encontrarExistente({ phone: dados.phone, email: dados.email });
    // A reunião chegou antes do formulário e já criou um cartão: é ele que recebe o formulário, em vez de nascer outro
    const doCalendly = leadSoDoCalendly(dados.respostaId);
    if (doCalendly && (!existente || existente === doCalendly.id)) {
      completarLeadDoCalendly(doCalendly.id, dados);
      return { leadId: doCalendly.id, novo: true };
    }
    if (doCalendly) passarReunioes(doCalendly.id, existente); // a pessoa já era lead: a reunião vai para o cartão dela
    if (existente) {
      const extra = lerJson(get('SELECT extra FROM leads WHERE id = ?', [existente])?.extra) || {};
      if (extra.parcial && dados.completo) {
        // O lead tinha só uma resposta parcial e agora terminou o formulário (numa resposta nova): o cartão passa a mostrar a completa
        gravarFormularioNoLead(existente, dados, { mesmaResposta: false });
        registrarEvento({ leadId: existente, type: 'form_completed', data: detalhes });
        return { leadId: existente, novo: false, tipo: 'form_completed' };
      }
      // Mesmo lead respondeu de novo: completa dados que faltavam e registra no histórico
      run(
        `UPDATE leads SET
           name = COALESCE(name, ?), phone = COALESCE(phone, ?), email = COALESCE(email, ?),
           form_started_at = COALESCE(form_started_at, ?), updated_at = ?
         WHERE id = ?`,
        [dados.name, dados.phone, dados.email, dados.iniciadoEm, agora(), existente]
      );
      atualizarEntrada(existente);
      if (dados.localizacao) gravarLocalizacao(existente, dados.localizacao);
      registrarEvento({ leadId: existente, type: 'form_resubmitted', data: detalhes });
      // Telefone novo neste lead: puxa a conversa de WhatsApp que já existia com ele
      const telefone = get('SELECT phone FROM leads WHERE id = ?', [existente])?.phone;
      if (telefone) vincularConversasExistentes(existente, telefone);
      return { leadId: existente, novo: false };
    }

    const leadId = criarLead({ name: dados.name, phone: dados.phone, email: dados.email, source: 'yayforms', extra: { ...detalhes, localizacao: dados.localizacao } });
    if (dados.iniciadoEm) {
      run('UPDATE leads SET form_started_at = ? WHERE id = ?', [dados.iniciadoEm, leadId]);
      atualizarEntrada(leadId);
    }
    registrarEvento({ leadId, type: dados.completo ? 'form_submitted' : 'form_partial', data: detalhes });
    return { leadId, novo: true };
  });
}

// A mesma resposta do Yay! Forms chegando de novo. Devolve { leadId } se atualizou o lead,
// { duplicado: leadId } se não trouxe nada novo, ou null se o lead não existe mais (processa como resposta nova).
function atualizarMesmaResposta(anterior, body) {
  const dados = lerDados(body);
  const antes = lerDados(lerJson(anterior.payload) || {});
  const leadExiste = anterior.lead_id && get('SELECT id FROM leads WHERE id = ?', [anterior.lead_id]);
  if (!trouxeNovidade(antes, dados)) return { duplicado: anterior.lead_id };
  if (!leadExiste) return null;
  return tx(() => {
    const r = gravarFormularioNoLead(anterior.lead_id, dados, { mesmaResposta: true });
    const tipo = r?.eraParcial && !r.ficouParcial ? 'form_completed' : 'form_updated';
    registrarEvento({ leadId: anterior.lead_id, type: tipo, data: detalhesDe(dados) });
    return { leadId: anterior.lead_id, tipo };
  });
}

// Processa um webhook já guardado em webhook_events e marca o status. A mesma resposta chegando de novo:
// a parcial seguida da completa (mesmo ID) atualiza o lead; reenvio sem nada novo (botão "Test" repetido,
// "Executar em respostas anteriores") vira "duplicado" e não cria registro.
function receber(eventoId, body) {
  const respostaId = body.response?.id ? String(body.response.id) : null;
  const anterior = respostaId && get(
    `SELECT id, lead_id, payload FROM webhook_events
      WHERE source = 'yayforms' AND status = 'processed' AND id != ? AND resposta_id = ?
      ORDER BY id DESC LIMIT 1`,
    [eventoId, respostaId]
  );
  const mesma = anterior ? atualizarMesmaResposta(anterior, body) : null;
  if (mesma && 'duplicado' in mesma) {
    run("UPDATE webhook_events SET status = 'duplicado', lead_id = ? WHERE id = ?", [mesma.duplicado || null, eventoId]);
    return { leadId: mesma.duplicado || null, novo: false, duplicado: true };
  }
  if (mesma?.leadId) {
    run("UPDATE webhook_events SET status = 'processed', lead_id = ? WHERE id = ?", [mesma.leadId, eventoId]);
    return { leadId: mesma.leadId, novo: false, atualizado: true, tipo: mesma.tipo };
  }
  const { leadId, novo, tipo } = processar(body);
  run("UPDATE webhook_events SET status = 'processed', lead_id = ? WHERE id = ?", [leadId, eventoId]);
  return { leadId, novo, tipo };
}

// ------------------------------------------------------------------ distribuição entre ambientes
// A resposta do formulário vai para o ambiente decidido pela distribuição (Administração → Distribuição de leads) ou,
// se o contato já é lead em algum ambiente, para esse lead. Tudo o que vem depois (criar o lead, a saudação automática,
// a Alice) roda dentro desse ambiente.
async function receberDistribuido(eventoId, body, { esperouMs = 0 } = {}) {
  if (!ambientePrincipal()) {
    const r = receber(eventoId, body);
    const reserva = registrarReserva(r.leadId, lerDados(body));
    if (!r.duplicado) { conhecerFormulario(body); saudar(r); }
    if (reserva) aoReservar(reserva);
    return r;
  }
  const respostaId = body.response?.id ? String(body.response.id) : null;
  const anterior = respostaId && semAmbiente(() => get(
    `SELECT e.lead_id, l.ambiente_id FROM webhook_events e JOIN leads l ON l.id = e.lead_id
      WHERE e.source = 'yayforms' AND e.status = 'processed' AND e.id != ? AND e.resposta_id = ?
      ORDER BY e.id DESC LIMIT 1`,
    [eventoId, respostaId]
  ));
  let destino = anterior ? { ambienteId: anterior.ambiente_id ?? ambientePrincipal(), modo: 'existente', motivo: 'mesma resposta do formulário' } : null;
  if (!destino) {
    const dados = lerDados(body);
    // A reunião já criou um cartão para esta resposta: o formulário vai para o ambiente dele
    const doCalendly = !semAmbiente(() => encontrarExistente({ phone: dados.phone, email: dados.email })) && semAmbiente(() => leadSoDoCalendly(respostaId));
    if (doCalendly) destino = { ambienteId: doCalendly.ambiente_id ?? ambientePrincipal(), modo: 'existente', motivo: 'a reunião do Calendly chegou antes do formulário' };
    else destino = await decidirDestino({ phone: dados.phone, email: dados.email }, { esperouMs });
  }
  if (destino.esperar) {
    run("UPDATE webhook_events SET status = 'aguardando_distribuicao' WHERE id = ?", [eventoId]);
    return { aguardando: true };
  }
  return noAmbiente(destino.ambienteId, () => {
    const r = receber(eventoId, body);
    if (r.novo && r.leadId) {
      registrarEvento({
        leadId: r.leadId, type: 'distribuido',
        data: { modo: destino.modo, motivo: destino.motivo, ambiente: nomeDoAmbiente(destino.ambienteId), numero_id: destino.numeroId || null },
      });
      // O 1º contato sai pelo número que a distribuição escolheu (se a Alice atende nele)
      if (destino.numeroId) run("UPDATE leads SET extra = json_set(extra, '$.distribuicao', json(?)) WHERE id = ?", [JSON.stringify({ numero_id: destino.numeroId, modo: destino.modo }), r.leadId]);
    }
    // A reserva entra antes da saudação: a Alice já nasce sabendo que o lead agendou
    const reserva = registrarReserva(r.leadId, lerDados(body));
    if (!r.duplicado) {
      conhecerFormulario(body);
      saudar(r);
    }
    if (reserva) aoReservar(reserva);
    return { ...r, ambienteId: destino.ambienteId };
  });
}

// Webhooks esperando o lead chamar no WhatsApp (modo "onde chamou"): confere a cada 30 s
async function processarAguardando() {
  const pendentes = all("SELECT id, payload, received_at FROM webhook_events WHERE source = 'yayforms' AND status = 'aguardando_distribuicao' ORDER BY id LIMIT 50");
  for (const ev of pendentes) {
    try {
      const esperouMs = Date.now() - Date.parse(ev.received_at);
      const r = await receberDistribuido(ev.id, lerJson(ev.payload) || {}, { esperouMs });
      if (!r.aguardando) console.log(`[yayforms] lead distribuído depois da espera #${r.leadId}`);
    } catch (err) {
      run("UPDATE webhook_events SET status = 'error', error = ? WHERE id = ?", [err.message, ev.id]);
      console.error('[yayforms] distribuição depois da espera:', err.message);
    }
  }
}

// Saudação automática no WhatsApp (aba Disparos). Nunca derruba o recebimento do webhook.
function saudar(r) {
  try {
    aoReceberLeadYay(r);
  } catch (err) {
    console.error('[yayforms] não consegui agendar a saudação automática:', err.message);
  }
  // IA de primeiro contato (se estiver ligada e a saudação automática acima estiver desligada)
  avisarGancho('yayforms:lead', r);
}

// Leads que vieram do Yay! Forms antes da versão com "form_started_at": lê o início do formulário
// nos webhooks guardados. Roda ao ligar o CRM e só mexe em leads que ainda estão sem o horário.
function preencherInicioDosAntigos() {
  try {
    const pendentes = all(
      `SELECT e.lead_id, e.payload FROM webhook_events e JOIN leads l ON l.id = e.lead_id
        WHERE e.source = 'yayforms' AND e.status = 'processed' AND l.form_started_at IS NULL
        ORDER BY e.id`
    );
    let preenchidos = 0;
    const feitos = new Set();
    for (const ev of pendentes) {
      if (feitos.has(ev.lead_id)) continue;
      const { iniciadoEm } = extrairInicio(lerJson(ev.payload) || {});
      if (!iniciadoEm) continue;
      run('UPDATE leads SET form_started_at = ? WHERE id = ? AND form_started_at IS NULL', [iniciadoEm, ev.lead_id]);
      atualizarEntrada(ev.lead_id);
      feitos.add(ev.lead_id);
      preenchidos++;
    }
    if (preenchidos) console.log(`[yayforms] horário de início do formulário preenchido em ${preenchidos} lead(s) antigo(s)`);
  } catch (err) {
    console.error('[yayforms] não consegui preencher o início dos leads antigos:', err.message);
  }
}

// Leads de antes da versão 0.46: lê a localização nos webhooks guardados (o mais novo que tiver). Só mexe em quem está sem.
export function preencherLocalizacaoDosAntigos() {
  try {
    const pendentes = all(
      `SELECT e.lead_id, e.payload FROM webhook_events e JOIN leads l ON l.id = e.lead_id
        WHERE e.source = 'yayforms' AND e.status IN ('processed', 'duplicado') AND json_extract(l.extra, '$.localizacao') IS NULL
          AND json_extract(e.payload, '$.response.geolocation') IS NOT NULL
        ORDER BY e.id DESC`
    );
    const feitos = new Set();
    for (const ev of pendentes) {
      if (feitos.has(ev.lead_id)) continue;
      const local = extrairLocalizacao(lerJson(ev.payload) || {});
      if (!local) continue;
      gravarLocalizacao(ev.lead_id, local);
      feitos.add(ev.lead_id);
    }
    if (feitos.size) console.log(`[yayforms] localização preenchida em ${feitos.size} lead(s) antigo(s)`);
    return feitos.size;
  } catch (err) {
    console.error('[yayforms] não consegui preencher a localização dos leads antigos:', err.message);
    return 0;
  }
}

// Até a versão 0.45 a resposta parcial do formato V2 era gravada como completa. Uma vez só, confere os leads pelos webhooks
// guardados: basta um webhook concluído para o lead ser completo. Não cria evento nem avisa ninguém (nada é enviado).
export function corrigirParciaisAntigos() {
  if (lerEstado('yayforms').parciais_corrigidos) return 0;
  try {
    const situacao = new Map(); // lead → { completo, sinal }
    for (const ev of all("SELECT lead_id, payload FROM webhook_events WHERE source = 'yayforms' AND lead_id IS NOT NULL AND status IN ('processed', 'duplicado') ORDER BY id")) {
      const s = extrairSituacao(lerJson(ev.payload) || {});
      if (!situacao.get(ev.lead_id)?.completo) situacao.set(ev.lead_id, s);
    }
    let n = 0;
    tx(() => {
      for (const [leadId, s] of situacao) {
        if (s.completo) continue;
        n += Number(run(
          `UPDATE leads SET extra = json_set(extra, '$.parcial', json('true'), '$.sinal_parcial', ?)
            WHERE id = ? AND json_extract(extra, '$.form_id') IS NOT NULL AND COALESCE(json_extract(extra, '$.parcial'), 0) = 0`,
          [s.sinal, leadId]
        ).changes);
      }
      salvarEstado('yayforms', { parciais_corrigidos: agora() });
    });
    if (n) console.log(`[yayforms] ${n} lead(s) antigo(s) com formulário incompleto estavam como completo: corrigidos`);
    return n;
  } catch (err) {
    console.error('[yayforms] não consegui conferir os formulários incompletos antigos:', err.message);
    return 0;
  }
}

let relogio = null;
let relogioDistribuicao = null;
let relogioReunioes = null;

export default {
  name: 'yayforms',
  // Ao ligar (inclusive logo depois de atualizar): troca códigos por nomes em todos os leads e no histórico já gravados,
  // busca no Yay! Forms o que faltar e repete a busca a cada 6 h para formulários novos ou renomeados
  start() {
    setTimeout(() => prepararCatalogo(), 3000).unref();
    relogio = setInterval(() => {
      if (!tokenYay()) return;
      sincronizar().then((r) => (r.sem_token ? null : aplicarNomes())).catch(() => {});
    }, 6 * 60 * 60 * 1000);
    relogio.unref();
    relogioDistribuicao = setInterval(() => { processarAguardando().catch(() => {}); }, 30000);
    relogioDistribuicao.unref();
    // Dia e hora das reuniões marcadas pelo formulário
    const volta = () => { voltaDoRelogio().catch((err) => console.error('[yayforms] reuniões do formulário:', err.message)); };
    setTimeout(volta, 6000).unref();
    relogioReunioes = setInterval(volta, 60000);
    relogioReunioes.unref();
  },
  stop() {
    if (relogio) clearInterval(relogio);
    if (relogioDistribuicao) clearInterval(relogioDistribuicao);
    if (relogioReunioes) clearInterval(relogioReunioes);
  },
  register(app) {
    preencherInicioDosAntigos();
    preencherLocalizacaoDosAntigos();
    corrigirParciaisAntigos();
    try {
      recuperarReservasAntigas();
    } catch (err) {
      console.error('[yayforms] não consegui recuperar as reuniões das respostas antigas:', err.message);
    }
    esquecerCache();
    const r = Router();

    r.post('/:token', async (req, res) => {
      if (!config.yayforms.token || !iguaisSeguro(req.params.token, config.yayforms.token)) {
        return res.status(404).json({ erro: 'Não encontrado' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const assinatura = conferirAssinatura(req);
      if (!assinatura.ok) {
        // Guarda mesmo assim (sem processar): depois de cadastrar o segredo certo, dá para reprocessar pela tela
        run(
          "INSERT INTO webhook_events (source, payload, status, error) VALUES (?, ?, 'assinatura_invalida', ?)",
          ['yayforms', JSON.stringify(body), 'Assinatura não bate com nenhum segredo cadastrado']
        );
        console.warn('[yayforms] assinatura inválida — cabeçalhos recebidos:', Object.keys(req.headers).join(', '));
        return res.status(401).json({ erro: 'Assinatura inválida' });
      }
      marcarUso(assinatura.segredoId);

      // 1) Guarda o payload bruto antes de qualquer coisa: nenhum lead se perde
      const eventoId = Number(run('INSERT INTO webhook_events (source, payload) VALUES (?, ?)', ['yayforms', JSON.stringify(body)]).lastInsertRowid);

      // 2) Processa
      try {
        // Ambiente do lead (distribuição) → cria/atualiza o lead lá; o formulário desconhecido ganha nome em segundo
        // plano e a saudação automática / a Alice daquele ambiente entram em seguida
        const r = await receberDistribuido(eventoId, body);
        if (r.aguardando) return res.json({ ok: true, aguardando: true });
        if (r.duplicado) return res.json({ ok: true, lead_id: r.leadId, duplicado: true });
        console.log(`[yayforms] ${r.novo ? 'novo lead' : r.tipo === 'form_completed' ? 'terminou o formulário:' : 'lead existente atualizado'} #${r.leadId}${r.ambienteId ? ` (ambiente ${nomeDoAmbiente(r.ambienteId)})` : ''}`);
        res.json({ ok: true, lead_id: r.leadId, novo: r.novo, atualizado: Boolean(r.atualizado) });
      } catch (err) {
        run("UPDATE webhook_events SET status = 'error', error = ? WHERE id = ?", [err.message, eventoId]);
        console.error('[yayforms] erro ao processar:', err.message);
        // Responde 200 mesmo assim: o payload está salvo e pode ser reprocessado
        res.json({ ok: false, guardado: true });
      }
    });

    app.use('/webhooks/yayforms', r);

    // Administração: ver os últimos webhooks recebidos e reprocessar os que deram erro
    const adm = Router();
    adm.use(exigirLogin, exigirAdmin);

    adm.get('/eventos', (req, res) => {
      const eventos = all(
        `SELECT id, status, error, lead_id, received_at, payload FROM webhook_events
          WHERE source = 'yayforms' ORDER BY received_at DESC, id DESC LIMIT 50`
      ).map(({ payload, ...ev }) => {
        // "parcial" = a pessoa começou o formulário e não terminou (opção "Enviar respostas incompletas" do Yay! Forms)
        const { completo, sinal } = extrairSituacao(lerJson(payload) || {});
        return { ...ev, parcial: !completo, sinal_parcial: sinal };
      });
      res.json({ eventos });
    });

    adm.post('/eventos/:id/reprocessar', async (req, res) => {
      const id = idValido(req.params.id);
      const evento = id ? get("SELECT payload FROM webhook_events WHERE id = ? AND source = 'yayforms'", [id]) : null;
      if (!evento) return res.status(404).json({ erro: 'Evento não encontrado' });
      run('UPDATE webhook_events SET error = NULL WHERE id = ?', [id]);
      // Reprocessar não depende do ambiente aberto na tela: vai para onde a distribuição mandar
      const r = await semAmbiente(() => receberDistribuido(id, lerJson(evento.payload) || {}, { esperouMs: Infinity }));
      res.json({ ok: true, lead_id: r.leadId, novo: r.novo, duplicado: Boolean(r.duplicado) });
    });

    // Formulários que já mandaram respostas (o webhook só traz o ID; aqui dá para dar um nome)
    adm.get('/formularios', (req, res) => {
      const nomes = lerEstado('yayforms').nomes || {};
      const vistos = all(
        `SELECT json_extract(payload, '$.response.formId') AS form_id, count(*) AS respostas, max(received_at) AS ultima
           FROM webhook_events
          WHERE source = 'yayforms' AND json_extract(payload, '$.response.formId') IS NOT NULL
          GROUP BY form_id ORDER BY ultima DESC`
      );
      res.json({ formularios: vistos.map((f) => ({ ...f, ...infoFormulario(f.form_id), nome: nomes[f.form_id] || null })) });
    });

    adm.put('/formularios/:formId', (req, res) => {
      const formId = String(req.params.formId || '').slice(0, 64);
      const nome = String(req.body?.nome || '').trim().slice(0, 120);
      if (!/^[\w-]+$/.test(formId)) return res.status(400).json({ erro: 'Formulário inválido' });
      const nomes = { ...(lerEstado('yayforms').nomes || {}) };
      if (nome) nomes[formId] = nome; else delete nomes[formId];
      tx(() => {
        salvarEstado('yayforms', { nomes });
        // Atualiza os leads que já vieram desse formulário
        // Sem nome à mão, volta para o nome do Yay! Forms (aplicarNomes logo abaixo)
        run(
          `UPDATE leads SET extra = json_set(extra, '$.formulario', ?) WHERE json_extract(extra, '$.form_id') = ?`,
          [nome || null, formId]
        );
      });
      esquecerCache();
      aplicarNomes();
      res.json({ ok: true });
    });

    adm.get('/config', (req, res) => {
      res.json({
        caminho: `${config.basePath}/webhooks/yayforms/${config.yayforms.token}`,
        url: config.publicOrigin
          ? `${config.publicOrigin}${config.basePath}/webhooks/yayforms/${config.yayforms.token}`
          : null,
        assinatura_ativa: segredosCadastrados().length > 0,
      });
    });

    // Segredos dos webhooks (um por webhook criado no Yay! Forms). O valor nunca volta inteiro para a tela.
    adm.get('/segredos', (req, res) => {
      res.json({
        segredos: segredosCadastrados().map((s) => ({
          id: s.id, nome: s.nome, final: mascarar(s.segredo), fixo: Boolean(s.fixo),
          criado_em: s.criado_em || null, ultimo_uso: s.ultimo_uso || null,
        })),
      });
    });

    adm.post('/segredos', (req, res) => {
      const segredo = String(req.body?.segredo || '').trim();
      const nome = String(req.body?.nome || '').trim().slice(0, 80) || 'Webhook';
      if (segredo.length < 8 || segredo.length > 256 || /\s/.test(segredo)) {
        return res.status(400).json({ erro: 'Cole o "Secret" exatamente como aparece no Yay! Forms (sem espaços).' });
      }
      if (segredosCadastrados().some((s) => s.segredo === segredo)) {
        return res.status(409).json({ erro: 'Esse segredo já está cadastrado.' });
      }
      const lista = Array.isArray(lerEstado('yayforms').segredos) ? lerEstado('yayforms').segredos : [];
      const novo = { id: crypto.randomUUID(), nome, segredo, criado_em: agora(), ultimo_uso: null };
      salvarEstado('yayforms', { segredos: [...lista, novo] });
      res.json({ ok: true, id: novo.id });
    });

    adm.delete('/segredos/:id', (req, res) => {
      const lista = Array.isArray(lerEstado('yayforms').segredos) ? lerEstado('yayforms').segredos : [];
      const resto = lista.filter((s) => s.id !== req.params.id);
      if (resto.length === lista.length) return res.status(404).json({ erro: 'Segredo não encontrado (os do .env só saem editando o .env).' });
      salvarEstado('yayforms', { segredos: resto });
      res.json({ ok: true });
    });

    // Token da API do Yay! Forms: nomes dos formulários, textos das perguntas e horário das reuniões
    adm.get('/catalogo', (req, res) => res.json({ ...montarStatus(), reunioes: statusDasReunioes() }));

    adm.post('/reunioes', async (req, res) => {
      if (!tokenYay()) return res.status(400).json({ erro: 'Cole o token da API do Yay! Forms primeiro.' });
      try {
        res.json({ ok: true, resumo: await conferirReservas() });
      } catch (err) {
        res.status(err.status || 500).json({ erro: err.message });
      }
    });

    adm.post('/token', async (req, res) => {
      try {
        await conectarComToken(req.body?.token);
        const resumo = await sincronizar({ forcar: true });
        const aplicados = aplicarNomes();
        conferirReservas().catch(() => {}); // já traz os horários que faltavam
        res.json({ ok: true, resumo, aplicados });
      } catch (err) {
        res.status(err.status === 400 || err.status === 502 ? err.status : 500).json({ erro: err.message });
      }
    });

    adm.delete('/token', (req, res) => {
      removerToken();
      res.json({ ok: true });
    });

    // "Buscar nomes agora": consulta de novo todos os formulários e reaplica nos leads e no histórico
    adm.post('/sincronizar', async (req, res) => {
      if (!tokenYay()) return res.status(400).json({ erro: 'Cole o token da API do Yay! Forms primeiro.' });
      try {
        const resumo = await sincronizar({ forcar: true });
        res.json({ ok: true, resumo, aplicados: aplicarNomes(), status: montarStatus() });
      } catch (err) {
        res.status(502).json({ erro: err.message });
      }
    });

    app.use('/api/yayforms', adm);
  },
};
