// Regras de negócio dos leads, reaproveitadas por outros módulos (ex.: Yay! Forms, WhatsApp)
import { get, all, run, tx } from '../../db.js';
import { ambienteParaGravar } from '../../ambiente.js';
import { config } from '../../config.js';
import { registrarEvento, lerJson } from '../../events.js';
import { variantesTelefone, ErroHttp } from '../../util.js';
import { ligarConversasDoLead } from '../whatsapp/ligacao.js';
import { rotuloFormulario, rotuloPergunta } from '../yayforms/catalogo.js';

// 1º parâmetro (?) = horas de follow-up. Calcula a última atividade e se o lead está atrasado.
export const BASE_LEADS = `
  SELECT
    l.id, l.name, l.phone, l.email, l.company, l.source, l.stage_id, l.owner_id, l.notes, l.extra,
    l.last_contact_at, l.first_contact_at, l.stage_changed_at, l.created_at, l.updated_at, l.form_started_at,
    l.waiting_since, l.waiting_note, wu.name AS waiting_by_name,
    l.closing_since, l.closing_note, cu.name AS closing_by_name,
    l.noshow_since, nu.name AS noshow_by_name,
    l.ia_temperatura, l.ia_resumo, l.ia_objecao, l.ia_avaliado_em,
    (SELECT 1 FROM ia_conversas ic WHERE ic.lead_id = l.id AND ic.status = 'aguardando_humano' LIMIT 1) AS ia_aguardando,
    (SELECT f.etapa FROM ia_followups f WHERE f.lead_id = l.id AND f.status = 'ativo') AS fu_etapa,
    (SELECT f.proximo_em FROM ia_followups f WHERE f.lead_id = l.id AND f.status = 'ativo') AS fu_proximo_em,
    json_extract(l.extra, '$.formulario') AS form_name,
    json_extract(l.extra, '$.form_id') AS form_id,
    json_extract(l.extra, '$.respostas') AS form_answers,
    json_extract(l.extra, '$.parcial') AS form_partial,
    json_extract(l.extra, '$.localizacao') AS local_json,
    (SELECT m.timestamp FROM wa_messages m WHERE m.lead_id = l.id ORDER BY m.timestamp DESC LIMIT 1) AS last_msg_at,
    (SELECT m.from_me FROM wa_messages m WHERE m.lead_id = l.id ORDER BY m.timestamp DESC LIMIT 1) AS last_msg_from_me,
    l.notif_cleared_at,
    (SELECT max(m.timestamp) FROM wa_messages m WHERE m.lead_id = l.id AND m.from_me = 0 AND m.type <> 'chamada') AS last_in_at,
    (SELECT max(m.timestamp) FROM wa_messages m WHERE m.lead_id = l.id AND m.from_me = 1 AND m.type <> 'chamada') AS last_out_at,
    s.name AS stage_name, s.kind AS stage_kind,
    u.name AS owner_name, u.photo_at AS owner_foto,
    COALESCE(l.last_contact_at, l.created_at) AS last_activity_at,
    (s.kind = 'open'
      AND (julianday('now') - julianday(COALESCE(l.last_contact_at, l.created_at))) * 24 > ?) AS followup_overdue,
    (SELECT count(*) FROM wa_messages m WHERE m.lead_id = l.id AND m.from_me = 0 AND m.read_at IS NULL) AS unread_count,
    (SELECT min(c.start_time) FROM calendly_events c
      WHERE c.lead_id = l.id AND c.status = 'active' AND c.start_time > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS next_meeting_at,
    (SELECT max(NULLIF(c.start_time, '')) FROM calendly_events c WHERE c.lead_id = l.id AND c.status = 'active') AS last_meeting_at,
    (SELECT count(*) FROM calendly_events c WHERE c.lead_id = l.id AND c.status = 'active' AND c.no_show = 0 AND c.start_time = '') AS meetings_sem_horario,
    (SELECT count(*) FROM calendly_events c WHERE c.lead_id = l.id AND c.status = 'active') AS meetings_active,
    (SELECT count(*) FROM calendly_events c WHERE c.lead_id = l.id AND c.status = 'canceled') AS meetings_canceled
  FROM leads l
  JOIN stages s ON s.id = l.stage_id
  LEFT JOIN users u ON u.id = l.owner_id
  LEFT JOIN users wu ON wu.id = l.waiting_by
  LEFT JOIN users cu ON cu.id = l.closing_by
  LEFT JOIN users nu ON nu.id = l.noshow_by
  WHERE amb_ok(l.ambiente_id)`;

// Tabelas que mudam o que aparece nos cartões do kanban (para o cache da lista saber quando recalcular)
export const TABELAS_DO_KANBAN = ['leads', 'stages', 'users', 'wa_messages', 'calendly_events', 'ia_conversas', 'ia_followups', 'ambientes'];

// Notificação do cartão: o lead mandou mensagem depois da nossa última resposta
// e depois da última vez que alguém limpou o aviso à mão. Responder pelo WhatsApp apaga sozinho.
export function semResposta(row) {
  const entrada = row.last_in_at;
  if (!entrada) return false;
  if (row.last_out_at && row.last_out_at >= entrada) return false;
  if (row.notif_cleared_at && row.notif_cleared_at >= entrada) return false;
  return true;
}

// Aguardando o lead responder: a última mensagem da conversa (texto, áudio, mídia — ligação não conta) saiu daqui
// (de alguém da equipe ou da Alice) e o lead ainda não respondeu. Só vale para leads em etapas em andamento.
// Devolve o momento da nossa última mensagem (desde quando estamos esperando) ou null.
export function aguardandoLeadDesde(row) {
  const saida = row.last_out_at;
  if (!saida || row.stage_kind !== 'open') return null;
  if (row.last_in_at && row.last_in_at >= saida) return null;
  return saida;
}

// Ajusta tipos vindos do SQLite (0/1 → booleano, texto JSON → objeto)
export function mapearLead(row, { comExtra = false } = {}) {
  if (!row) return null;
  const { extra, form_answers, local_json, ...resto } = row;
  const local = lerJson(local_json);
  const respostas = lerJson(form_answers);
  // Nunca mostra código do Yay! Forms: formulário e perguntas sem nome ganham um rótulo legível
  const comRotulo = (lista) =>
    Array.isArray(lista) ? lista.map((r) => (r && typeof r === 'object' ? { ...r, pergunta: rotuloPergunta(r.pergunta, r.id) } : r)) : lista;
  const lead = {
    ...resto,
    form_name: row.form_id || row.form_name ? rotuloFormulario(row.form_id, row.form_name) : null,
    followup_overdue: Boolean(row.followup_overdue),
    ia_aguardando: Boolean(row.ia_aguardando),
    last_msg_from_me: row.last_msg_from_me == null ? null : Boolean(row.last_msg_from_me),
    sem_resposta: semResposta(row),
    aguardando_lead_desde: aguardandoLeadDesde(row),
    form_partial: Boolean(row.form_partial),
    // Para o cartão (o CEP fica só na ficha)
    localizacao: local && typeof local === 'object' ? { cidade: local.cidade, estado: local.estado, uf: local.uf, pais: local.pais, pais_codigo: local.pais_codigo } : null,
    respostas: Array.isArray(respostas) ? respostas.map((r) => ({ id: r.id || null, pergunta: rotuloPergunta(r.pergunta, r.id), resposta: r.resposta })) : [],
  };
  if (comExtra) {
    const e = lerJson(extra);
    lead.extra = e && typeof e === 'object'
      ? { ...e, ...(e.form_id || e.formulario ? { formulario: rotuloFormulario(e.form_id, e.formulario) } : {}), ...(e.respostas ? { respostas: comRotulo(e.respostas) } : {}) }
      : e;
  }
  return lead;
}

export function buscarLead(id) {
  return mapearLead(get(`${BASE_LEADS} AND l.id = ?`, [config.followupHours, id]), { comExtra: true });
}

export function listarLeads(filtros, valores) {
  return all(
    `SELECT * FROM (${BASE_LEADS}) AS b
     ${filtros.length ? 'WHERE ' + filtros.join(' AND ') : ''}
     ORDER BY (waiting_since IS NOT NULL) DESC,
              CASE WHEN waiting_since IS NOT NULL THEN waiting_since END ASC,
              followup_overdue DESC,
              CASE WHEN followup_overdue THEN last_activity_at END ASC,
              created_at DESC
     LIMIT 2000`,
    [config.followupHours, ...valores]
  ).map((r) => mapearLead(r));
}

// Etapa onde os leads novos entram (marcada como "entrada" no editor de etapas)
export function primeiraEtapa() {
  return (
    get("SELECT id FROM stages WHERE role = 'entrada' AND kind = 'open' AND amb_ok(ambiente_id) LIMIT 1")?.id ||
    get("SELECT id FROM stages WHERE kind = 'open' AND amb_ok(ambiente_id) ORDER BY position, id LIMIT 1")?.id
  );
}

// Registra um contato com o lead (zera o follow-up e guarda o primeiro contato para as estatísticas)
export function registrarContatoLead(leadId, horario = new Date().toISOString()) {
  run(
    `UPDATE leads SET
       last_contact_at = CASE WHEN last_contact_at IS NULL OR last_contact_at < ? THEN ? ELSE last_contact_at END,
       first_contact_at = CASE WHEN first_contact_at IS NULL OR first_contact_at > ? THEN ? ELSE first_contact_at END,
       updated_at = ?
     WHERE id = ?`,
    [horario, horario, horario, horario, new Date().toISOString(), leadId]
  );
}

// Liga ao lead as conversas de WhatsApp que já existiam com o mesmo telefone (com e sem o 9º dígito)
export function vincularConversasExistentes(leadId, phone) {
  return ligarConversasDoLead(leadId, phone);
}

// Procura um lead existente pelo telefone (com e sem o 9º dígito) ou e-mail (evita duplicados)
export function encontrarExistente({ phone, email }) {
  const telefones = variantesTelefone(phone);
  const condicoes = [];
  const valores = [];
  if (telefones.length) {
    condicoes.push(`phone IN (${telefones.map(() => '?').join(', ')})`);
    valores.push(...telefones);
  }
  if (email) {
    condicoes.push('lower(email) = ?');
    valores.push(String(email).toLowerCase());
  }
  if (!condicoes.length) return null;
  const r = get(`SELECT id FROM leads WHERE (${condicoes.join(' OR ')}) AND amb_ok(ambiente_id) ORDER BY created_at DESC LIMIT 1`, valores);
  return r?.id || null;
}

// Procura o lead pelo ID da resposta do Yay! Forms (vem no link do Calendly, em utm_term).
// Primeiro pelos webhooks guardados (vale também para quem respondeu mais de uma vez), depois pelo que está no lead.
export function encontrarPorRespostaYay(respostaId) {
  if (!respostaId) return null;
  const pelosWebhooks = get(
    `SELECT e.lead_id FROM webhook_events e JOIN leads l ON l.id = e.lead_id
      WHERE e.source = 'yayforms' AND e.lead_id IS NOT NULL AND e.resposta_id = ? AND amb_ok(l.ambiente_id)
      ORDER BY e.id DESC LIMIT 1`,
    [respostaId]
  );
  if (pelosWebhooks?.lead_id) return pelosWebhooks.lead_id;
  return get("SELECT id FROM leads WHERE json_extract(extra, '$.resposta_id') = ? AND amb_ok(ambiente_id) ORDER BY created_at DESC LIMIT 1", [respostaId])?.id || null;
}

// Move o lead para a etapa indicada só se ele ainda estiver numa etapa anterior (nunca volta)
export function avancarEtapa(leadId, etapaId, userId = null) {
  const lead = get('SELECT l.stage_id, s.position, s.kind, s.name FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ?', [leadId]);
  const alvo = get('SELECT id, position, name FROM stages WHERE id = ? AND ambiente_id IS (SELECT ambiente_id FROM leads WHERE id = ?)', [etapaId, leadId]);
  if (!lead || !alvo || lead.kind !== 'open' || lead.position >= alvo.position) return false;
  const agoraIso = new Date().toISOString();
  run('UPDATE leads SET stage_id = ?, stage_changed_at = ?, updated_at = ? WHERE id = ?', [alvo.id, agoraIso, agoraIso, leadId]);
  registrarEvento({ leadId, userId, type: 'stage_changed', data: { de: lead.name, para: alvo.name } });
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// No-show: o lead agendou a reunião e não apareceu. O botão da ficha leva o lead para a coluna "No-show" (papel no_show)
// e marca as reuniões do Calendly que já passaram como perdidas, para o organizador não achar que a reunião foi feita.
// Chame dentro de uma transação.

/** Coluna das reuniões do ambiente atual (papel "reuniao" no editor de etapas), ou null */
export function etapaReuniao() {
  return get("SELECT id FROM stages WHERE role = 'reuniao' AND kind = 'open' AND amb_ok(ambiente_id) LIMIT 1")?.id || null;
}

// Coluna de no-show do ambiente do lead
function etapaNoShow(leadId) {
  return get("SELECT id, name FROM stages WHERE role = 'no_show' AND kind = 'open' AND ambiente_id IS (SELECT ambiente_id FROM leads WHERE id = ?) LIMIT 1", [leadId]);
}

function moverParaEtapa(leadId, de, para, userId, motivo) {
  const momento = new Date().toISOString();
  run('UPDATE leads SET stage_id = ?, stage_changed_at = ?, updated_at = ? WHERE id = ?', [para.id, momento, momento, leadId]);
  registrarEvento({ leadId, userId, type: 'stage_changed', data: { de: de.name, para: para.name, motivo } });
}

/**
 * Marca o no-show. Devolve false se o lead não existe.
 *  auto: marcado pelo organizador (a reunião passou sem link do Meet nem ligação atendida)
 *  deEtapaId: etapa de onde o lead saiu, quando ele foi arrastado para a coluna No-show (para o "Desfazer")
 */
export function marcarNoShow(leadId, userId = null, { auto = false, deEtapaId = null } = {}) {
  const lead = get('SELECT l.stage_id, l.noshow_since, s.name, s.kind FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ?', [leadId]);
  if (!lead) return false;
  if (lead.noshow_since) return true;
  const momento = new Date().toISOString();
  const perdida = get(
    "SELECT event_name, start_time FROM calendly_events WHERE lead_id = ? AND status = 'active' AND start_time <= ? ORDER BY start_time DESC LIMIT 1",
    [leadId, momento]
  );
  const comHorario = run("UPDATE calendly_events SET no_show = 1 WHERE lead_id = ? AND status = 'active' AND start_time <> '' AND start_time <= ?", [leadId, momento]).changes;
  // Só tem reserva do formulário sem horário: é a ela que o lead faltou
  if (!comHorario) run("UPDATE calendly_events SET no_show = 1 WHERE lead_id = ? AND status = 'active' AND start_time = ''", [leadId]);
  run('UPDATE leads SET noshow_since = ?, noshow_by = ?, noshow_from_stage_id = ?, updated_at = ? WHERE id = ?', [
    momento, userId, deEtapaId || (lead.kind === 'open' ? lead.stage_id : null), momento, leadId,
  ]);
  const dados = perdida?.start_time ? { evento: perdida.event_name, inicio: perdida.start_time } : {};
  if (auto) dados.auto = true;
  registrarEvento({ leadId, userId, type: 'no_show_on', data: dados });
  const alvo = etapaNoShow(leadId);
  const motivo = auto ? 'não compareceu à reunião (sem link do Meet nem ligação atendida)' : 'não compareceu à reunião';
  if (alvo && lead.kind === 'open' && lead.stage_id !== alvo.id) moverParaEtapa(leadId, lead, alvo, userId, motivo);
  return true;
}

/**
 * Tira o lead do no-show.
 *  motivo 'desfeito': marcado por engano — a reunião volta a contar e o lead volta para a etapa de onde saiu.
 *  motivo 'reagendou': agendou de novo — o lead vai para a etapa de reuniões (as reuniões perdidas continuam perdidas).
 */
export function sairDoNoShow(leadId, { userId = null, motivo = 'desfeito', etapaReuniaoId = null, dados = {} } = {}) {
  const lead = get(
    'SELECT l.stage_id, l.noshow_since, l.noshow_from_stage_id, s.name, s.kind, s.role FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ?',
    [leadId]
  );
  if (!lead) return false;
  if (!lead.noshow_since) return true;
  if (motivo === 'desfeito') run('UPDATE calendly_events SET no_show = 0 WHERE lead_id = ?', [leadId]);
  run('UPDATE leads SET noshow_since = NULL, noshow_by = NULL, noshow_from_stage_id = NULL, updated_at = ? WHERE id = ?', [new Date().toISOString(), leadId]);
  registrarEvento({ leadId, userId, type: 'no_show_off', data: { motivo, ...dados } });
  // Só mexe na etapa se o lead ainda estiver na coluna de no-show (se alguém já o moveu, fica onde está)
  if (lead.kind !== 'open' || lead.role !== 'no_show') return true;
  const destinoId = motivo === 'reagendou' ? etapaReuniaoId : lead.noshow_from_stage_id;
  const destino = destinoId ? get("SELECT id, name FROM stages WHERE id = ? AND kind = 'open'", [destinoId]) : null;
  if (destino && destino.id !== lead.stage_id) {
    moverParaEtapa(leadId, lead, destino, userId, motivo === 'reagendou' ? 'reagendou depois do no-show' : 'no-show desfeito');
  }
  return true;
}

/**
 * Lead movido à mão (arrastar ou em massa). Chame depois de gravar a etapa nova, dentro da transação.
 *  - entrou na coluna No-show: vira no-show de verdade (a reunião perdida não conta e o organizador não tira ele de lá
 *    sem link do Meet ou ligação atendida depois disso);
 *  - saiu da coluna No-show para outra: deixa de ser no-show (a reunião perdida continua perdida).
 */
export function noShowAoMoverAMao(leadId, deEtapaId, paraEtapaId, userId = null) {
  const papel = (id) => get('SELECT role FROM stages WHERE id = ?', [id])?.role || null;
  if (papel(paraEtapaId) === 'no_show') return marcarNoShow(leadId, userId, { deEtapaId });
  if (papel(deEtapaId) === 'no_show') return sairDoNoShow(leadId, { userId, motivo: 'movido' });
  return true;
}

/**
 * Guarda quando a pessoa realmente entrou (leads.entrada_em), que é o que separa os leads por período nas Estatísticas.
 * Mesma regra da migração 033. Chame depois de mudar a origem, o início do formulário ou a 1ª reunião do lead.
 */
export function atualizarEntrada(leadId) {
  run(
    `UPDATE leads SET entrada_em = CASE
       WHEN source = 'calendly' THEN COALESCE((SELECT min(c.booked_at) FROM calendly_events c WHERE c.lead_id = leads.id AND c.booked_at < leads.created_at), created_at)
       WHEN source = 'yayforms' AND julianday(created_at) - julianday(form_started_at) > 1 THEN form_started_at
       ELSE created_at END
     WHERE id = ?`,
    [leadId]
  );
}

export function criarLead(dados, { userId = null } = {}) {
  const stageId = dados.stage_id || primeiraEtapa();
  // O lead nasce no ambiente em que o código está rodando (a tela do ambiente, o número que recebeu, a distribuição)
  const { lastInsertRowid } = run(
    `INSERT INTO leads (name, phone, email, company, source, stage_id, owner_id, notes, extra, ambiente_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      dados.name || null,
      dados.phone || null,
      dados.email || null,
      dados.company || null,
      dados.source || 'manual',
      stageId,
      dados.owner_id || null,
      dados.notes || null,
      JSON.stringify(dados.extra || {}),
      ambienteParaGravar(),
    ]
  );
  const id = Number(lastInsertRowid);
  atualizarEntrada(id);
  registrarEvento({ leadId: id, userId, type: 'created', data: { origem: dados.source || 'manual' } });
  if (dados.phone) vincularConversasExistentes(id, dados.phone);
  return id;
}

// Ações em massa do kanban (cartões selecionados): mudar etapa e/ou responsável de vários leads de uma vez.
// Registra no histórico de cada lead só o que mudou de fato. Precisa rodar dentro de tx().
// Marcador "aguardando minha resposta" (waiting_*) ou "aguardando para fechar" (closing_*). Devolve false se o lead não existe.
// Ligar num lead que já está marcado só troca a nota (sem evento repetido); desligar o que já está desligado não faz nada.
const MARCADORES_COM_NOTA = {
  aguardando: { col: 'waiting', on: 'waiting_on', off: 'waiting_off' },
  fechando: { col: 'closing', on: 'closing_on', off: 'closing_off' },
};
export function alternarMarcador(tipo, leadId, ativo, { userId = null, nota = null } = {}) {
  const m = MARCADORES_COM_NOTA[tipo];
  if (!m) throw new ErroHttp(400, 'Marcador inválido');
  const lead = get(`SELECT ${m.col}_since AS desde FROM leads WHERE id = ?`, [leadId]);
  if (!lead) return false;
  const agoraIso = new Date().toISOString();
  if (ativo) {
    run(`UPDATE leads SET ${m.col}_since = COALESCE(${m.col}_since, ?), ${m.col}_by = ?, ${m.col}_note = ?, updated_at = ? WHERE id = ?`, [
      agoraIso, userId, nota, agoraIso, leadId,
    ]);
    if (!lead.desde) registrarEvento({ leadId, userId, type: m.on, data: { nota } });
  } else if (lead.desde) {
    run(`UPDATE leads SET ${m.col}_since = NULL, ${m.col}_by = NULL, ${m.col}_note = NULL, updated_at = ? WHERE id = ?`, [agoraIso, leadId]);
    registrarEvento({ leadId, userId, type: m.off, data: {} });
  }
  return true;
}

export function alterarLeadsEmMassa(ids, { stage_id, owner_id } = {}, userId = null) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 5000);
  if (!lista.length) return { alterados: 0 };
  const mudarEtapa = stage_id !== undefined;
  const mudarDono = owner_id !== undefined;
  const etapa = mudarEtapa ? get('SELECT id, name, ambiente_id FROM stages WHERE id = ? AND amb_ok(ambiente_id)', [stage_id]) : null;
  if (mudarEtapa && !etapa) throw new ErroHttp(400, 'Etapa não existe');
  const dono = mudarDono && owner_id ? get('SELECT id, name FROM users WHERE id = ?', [owner_id]) : null;
  if (mudarDono && owner_id && !dono) throw new ErroHttp(400, 'Responsável não existe');
  const agoraIso = new Date().toISOString();
  let alterados = 0;
  for (const id of lista) {
    const atual = get('SELECT l.stage_id, l.owner_id, l.ambiente_id, s.name AS etapa FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ? AND amb_ok(l.ambiente_id)', [id]);
    if (!atual) continue;
    if (mudarEtapa && (etapa.ambiente_id ?? null) !== (atual.ambiente_id ?? null)) continue;
    let mudou = false;
    if (mudarEtapa && atual.stage_id !== etapa.id) {
      run('UPDATE leads SET stage_id = ?, stage_changed_at = ?, updated_at = ? WHERE id = ?', [etapa.id, agoraIso, agoraIso, id]);
      registrarEvento({ leadId: id, userId, type: 'stage_changed', data: { de: atual.etapa, para: etapa.name } });
      noShowAoMoverAMao(id, atual.stage_id, etapa.id, userId);
      mudou = true;
    }
    const novoDono = dono ? dono.id : null;
    if (mudarDono && (atual.owner_id ?? null) !== novoDono) {
      run('UPDATE leads SET owner_id = ?, updated_at = ? WHERE id = ?', [novoDono, agoraIso, id]);
      registrarEvento({ leadId: id, userId, type: 'owner_changed', data: { para: dono?.name || null } });
      mudou = true;
    }
    if (mudou) alterados++;
  }
  return { alterados };
}

// Cartões selecionados no kanban: liga/desliga um marcador em todos de uma vez
//  marcador: aguardando | fechando | noshow | followup     ativo: true (ligar/colocar) | false (tirar)
// Cada lead é feito à parte: um que não pode (ex.: follow-up sem telefone) é pulado e os outros seguem.
// Quem já está no estado pedido não muda (e quem já está no follow-up continua do toque em que está).
export const MARCADORES_EM_MASSA = ['aguardando', 'fechando', 'noshow', 'followup'];
export async function marcarLeadsEmMassa(ids, marcador, ativo, userId = null) {
  if (!MARCADORES_EM_MASSA.includes(marcador)) throw new ErroHttp(400, 'Marcador inválido');
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 2000);
  if (!lista.length) throw new ErroHttp(400, 'Selecione pelo menos um lead');
  const fu = marcador === 'followup' ? await import('../ia/followup.js') : null;
  let alterados = 0;
  const pulados = [];
  for (const id of lista) {
    try {
      const mudou = tx(() => {
        const antes = get('SELECT waiting_since, closing_since, noshow_since FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [id]);
        if (!antes) throw new ErroHttp(404, 'Lead não encontrado');
        if (marcador === 'aguardando' || marcador === 'fechando') {
          const ligado = Boolean(marcador === 'aguardando' ? antes.waiting_since : antes.closing_since);
          if (ligado === ativo) return false;
          alternarMarcador(marcador, id, ativo, { userId });
          return true;
        }
        if (marcador === 'noshow') {
          if (Boolean(antes.noshow_since) === ativo) return false;
          if (ativo) marcarNoShow(id, userId); else sairDoNoShow(id, { userId, motivo: 'desfeito' });
          return true;
        }
        if (Boolean(fu.estadoDoLead(id).ativo) === ativo) return false;
        if (ativo) fu.colocarNoFollowup(id, { userId }); else fu.tirarDoFollowup(id, { userId });
        return true;
      });
      if (mudou) alterados++;
    } catch (e) {
      pulados.push({ id, motivo: e?.message || 'Erro' });
    }
  }
  return { alterados, pulados };
}
