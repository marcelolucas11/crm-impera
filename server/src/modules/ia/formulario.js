// O que a IA sabe do formulário do lead: se preencheu parcial ou completo, se tem reunião marcada
// e as respostas (pergunta: resposta). Telefone e e-mail ficam de fora: a IA não precisa deles.
import { get } from '../../db.js';
import { lerJson } from '../../events.js';
import { reservaSemHorario } from '../reunioes/horario.js';

const PARECE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PARECE_TELEFONE = /^[+()\-.\s\d]{8,22}$/;

// Agendou pelo próprio formulário e o dia e a hora ainda não chegaram ao CRM
const AGENDOU_SEM_HORARIO = 'SIM, já agendou pelo formulário, mas o dia e a hora ainda não chegaram ao CRM. Não diga que falta agendar e não invente o horário; se ele perguntar, a confirmação foi para o e-mail dele';

function dataDaReuniao(iso, fuso) {
  try {
    const d = new Date(iso);
    const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long', day: '2-digit', month: '2-digit' }).format(d);
    const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' }).format(d);
    return `${dia} às ${hora}`;
  } catch {
    return iso;
  }
}

/** Devolve null quando o lead não veio de formulário (ou não existe). */
export function dadosDoFormulario(leadId, cfg) {
  if (!leadId) return null;
  const lead = get('SELECT extra, source FROM leads WHERE id = ?', [leadId]);
  if (!lead) return null;
  const extra = lerJson(lead.extra) || {};
  const respostasBrutas = Array.isArray(extra.respostas) ? extra.respostas : [];
  if (lead.source !== 'yayforms' && !respostasBrutas.length) return null;

  const respostas = respostasBrutas
    .filter((r) => {
      const tipo = String(r?.tipo || '').toLowerCase();
      const valor = String(r?.valor || '').trim();
      if (!valor || tipo.includes('phone') || tipo.includes('email') || tipo.includes('tel')) return false;
      return !PARECE_EMAIL.test(valor) && !PARECE_TELEFONE.test(valor);
    })
    .map((r) => ({ titulo: r.titulo, valor: r.valor }));

  let reuniao = null;
  try {
    const ev = get(
      "SELECT start_time FROM calendly_events WHERE lead_id = ? AND status = 'active' AND start_time >= ? ORDER BY start_time LIMIT 1",
      [leadId, new Date(Date.now() - 2 * 3600000).toISOString()]
    );
    if (ev) reuniao = dataDaReuniao(ev.start_time, cfg?.fuso || 'America/Sao_Paulo');
    else if (reservaSemHorario(leadId)) reuniao = AGENDOU_SEM_HORARIO;
  } catch { /* sem Calendly */ }

  // Respostas da entrevista da Alice no Instagram (não é formulário)
  if (extra.origem_respostas === 'instagram') return { situacao: 'instagram', reuniao, respostas };
  const situacao = extra.parcial ? 'parcial' : reuniao ? 'completo_com_reuniao' : 'completo_sem_reuniao';
  return { situacao, reuniao, respostas, ...(extra.entrevista_instagram ? { direct: extra.entrevista_instagram.resumo || 'sem resumo' } : {}) };
}
