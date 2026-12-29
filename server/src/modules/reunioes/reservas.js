// Reunião marcada pelo próprio Yay! Forms. O webhook do formulário diz que a pessoa reservou (o campo de horário vem com o
// código da reserva); o dia e a hora vêm em seguida, pela API do Yay! Forms (yayforms/agendamentos.js).
import { get, all, run, tx, agora } from '../../db.js';
import { registrarEvento, lerJson } from '../../events.js';
import { ambienteParaGravar, noAmbiente } from '../../ambiente.js';
import { avisarGancho } from '../../ganchos.js';
import { avancarEtapa, etapaReuniao, sairDoNoShow } from '../leads/service.js';
import { interpretarPayload, RE_CODIGO_RESERVA, HORARIO_ESCOLHIDO } from '../yayforms/parser.js';
import { SEM_HORARIO } from './horario.js';

const NOME_PROVISORIO = 'Reunião marcada no formulário'; // até o Yay! Forms informar o título da agenda
const DIAS_PARA_RECUPERAR = 60;

/**
 * Guarda a reserva de uma resposta do formulário e leva o lead para a etapa de reuniões.
 * dados: resultado de interpretarPayload. Devolve o endereço da reserva nova, ou null (não agendou ou já estava guardada).
 * silencioso: recuperação de respostas antigas — não avisa a Alice nem os celulares.
 */
export function registrarReserva(leadId, dados, { silencioso = false, recebidaEm = null } = {}) {
  if (!leadId || !dados.agendamento || !dados.respostaId) return null;
  const uri = `yayforms:${dados.respostaId}`;
  return tx(() => {
    const lead = get('SELECT ambiente_id, noshow_since FROM leads WHERE id = ?', [leadId]);
    if (!lead) return null;
    const anterior = get('SELECT lead_id FROM calendly_events WHERE uri = ?', [uri]);
    if (anterior) {
      // O lead foi excluído e a mesma resposta voltou (reprocessar): a reserva passa para o cartão novo
      if (!anterior.lead_id) run('UPDATE calendly_events SET lead_id = ?, ambiente_id = ?, updated_at = ? WHERE uri = ?', [leadId, lead.ambiente_id, agora(), uri]);
      return null;
    }
    const agendouEm = dados.agendamento.em || recebidaEm || agora();
    run(
      `INSERT INTO calendly_events (uri, lead_id, event_name, start_time, status, invitee_name, invitee_email, invitee_phone,
                                    booked_at, yay_response_id, codigo_reserva, origem, avisado_em, notificado_em, ambiente_id, created_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, 'yayforms', ?, ?, ?, ?)`,
      [
        uri, leadId, NOME_PROVISORIO, SEM_HORARIO, dados.name, dados.email, dados.phone, agendouEm, dados.respostaId, dados.agendamento.codigo,
        silencioso ? agora() : null, silencioso ? agora() : null, lead.ambiente_id ?? ambienteParaGravar(), recebidaEm || agora(),
      ]
    );
    registrarEvento({ leadId, type: 'meeting_scheduled', data: { evento: NOME_PROVISORIO, origem: 'yayforms' } });
    const etapa = etapaReuniao();
    if (lead.noshow_since && lead.noshow_since < agendouEm) sairDoNoShow(leadId, { motivo: 'reagendou', etapaReuniaoId: etapa });
    else if (etapa && !lead.noshow_since) avancarEtapa(leadId, etapa);
    return uri;
  });
}

/** Avisa a Alice e os celulares sobre a reserva, uma única vez */
export function avisarReserva(uri) {
  if (!run('UPDATE calendly_events SET avisado_em = ? WHERE uri = ? AND avisado_em IS NULL', [agora(), uri]).changes) return false;
  const ev = get("SELECT lead_id, start_time, ambiente_id FROM calendly_events WHERE uri = ? AND status = 'active'", [uri]);
  if (!ev?.lead_id) return false;
  noAmbiente(ev.ambiente_id, () => avisarGancho('calendly:agendou', { leadId: ev.lead_id, uri, inicio: ev.start_time }));
  return true;
}

/**
 * Quem agendou pelo formulário antes de o CRM entender a reserva: lê os webhooks guardados. Roda ao ligar, pode repetir e
 * não manda nada a ninguém. Também troca o código da reserva por um texto nas respostas do cartão.
 */
export function recuperarReservasAntigas() {
  const desde = new Date(Date.now() - DIAS_PARA_RECUPERAR * 86400000).toISOString();
  const guardados = all(
    `SELECT w.lead_id, w.payload, w.received_at, l.ambiente_id FROM webhook_events w JOIN leads l ON l.id = w.lead_id
      WHERE w.source = 'yayforms' AND w.status IN ('processed', 'duplicado') AND w.received_at >= ?
        AND NOT EXISTS (SELECT 1 FROM calendly_events c WHERE c.uri = 'yayforms:' || w.resposta_id)
      ORDER BY w.id`,
    [desde]
  );
  let n = 0;
  for (const w of guardados) {
    const dados = interpretarPayload(lerJson(w.payload) || {});
    if (!dados.agendamento) continue;
    noAmbiente(w.ambiente_id, () => {
      if (!registrarReserva(w.lead_id, dados, { silencioso: true, recebidaEm: w.received_at })) return;
      n++;
      const extra = lerJson(get('SELECT extra FROM leads WHERE id = ?', [w.lead_id])?.extra) || {};
      if (!Array.isArray(extra.respostas)) return;
      extra.respostas = extra.respostas.map((r) => (RE_CODIGO_RESERVA.test(r?.resposta) ? { ...r, resposta: HORARIO_ESCOLHIDO } : r));
      run('UPDATE leads SET extra = ? WHERE id = ?', [JSON.stringify(extra), w.lead_id]);
    });
  }
  if (n) console.log(`[yayforms] ${n} reunião(ões) marcada(s) pelo formulário recuperada(s) das respostas já recebidas`);
  return n;
}
