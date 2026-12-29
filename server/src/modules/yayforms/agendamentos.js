// Dia, hora e link das reuniões marcadas pelo próprio Yay! Forms. O webhook manda só o código da reserva; com o token da API
// (o mesmo dos nomes dos formulários) o CRM pergunta ao Yay! Forms o que é esse código, como o painel deles faz:
//   GET /calendar-bookings?ids=a,b → [{ id, startAt, endAt, status, meetUrl, eventTypeTitle, cancelReason, ... }]
// Esta consulta não está na documentação pública da API: se mudar, a reserva continua valendo, só que sem horário, e o erro
// aparece em Configurações → Administração → Yay! Forms.
import { get, all, run, tx, agora } from '../../db.js';
import { noAmbiente, semAmbiente } from '../../ambiente.js';
import { registrarEvento } from '../../events.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { etapaReuniao, sairDoNoShow } from '../leads/service.js';
import { SEM_HORARIO, limiteDaReserva } from '../reunioes/horario.js';
import { avisarReserva } from '../reunioes/reservas.js';
import { chamarYay, tokenYay, ErroYay } from './catalogo.js';

const MIN = 60000;
const DIA = 86400000;
const POR_CONSULTA = 50;
const INTERVALO = 5 * MIN;
const RESERVA_RECENTE = 60 * MIN;
const MAX_DIAS_PARA_TRAS = 60;
// Com o token, a Alice e a notificação esperam o horário chegar por este tempo; depois vão sem ele
const ESPERA_HORARIO = 5 * MIN;
const CONFERIR_APOS = [3000, 20000];

// Data (texto ou milissegundos) no formato do banco, ou null
const iso = (d) => { const t = typeof d === 'number' ? d : Date.parse(d || ''); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

/** Reservas que ainda podem mudar: as sem horário e as que não aconteceram (de qualquer ambiente: o token é da empresa) */
export function reservasParaConferir(agoraMs = Date.now()) {
  return semAmbiente(() => all(
    `SELECT uri, codigo_reserva, booked_at, start_time, ambiente_id FROM calendly_events
      WHERE origem = 'yayforms' AND codigo_reserva IS NOT NULL AND status = 'active'
        AND ((start_time = '' AND booked_at >= ?) OR start_time >= ?) ORDER BY booked_at DESC`,
    [iso(agoraMs - MAX_DIAS_PARA_TRAS * DIA), iso(agoraMs - 2 * 60 * MIN)]
  ));
}

/** Grava o que o Yay! Forms diz da reserva. Devolve 'horario' | 'remarcada' | 'cancelada' | null (nada mudou para o lead). */
export function aplicarReserva(uri, r) {
  return tx(() => {
    const antes = get('SELECT * FROM calendly_events WHERE uri = ?', [uri]);
    if (!antes || antes.status !== 'active') return null;
    const inicio = iso(r.startAt) || antes.start_time;
    const nome = String(r.eventTypeTitle || '').trim().slice(0, 200) || antes.event_name;
    const link = /^https:\/\/\S+$/.test(r.meetUrl || '') ? r.meetUrl : antes.join_url;
    const cancelada = /^cancel/i.test(r.status || '');
    const novo = { event_name: nome, start_time: inicio, end_time: iso(r.endAt) || antes.end_time, join_url: link, status: cancelada ? 'canceled' : 'active' };
    if (Object.keys(novo).every((k) => novo[k] === antes[k])) return null; // sem mudança não grava: o kanban não recarrega à toa
    run(
      'UPDATE calendly_events SET event_name = ?, start_time = ?, end_time = ?, join_url = ?, status = ?, updated_at = ? WHERE uri = ?',
      [...Object.values(novo), agora(), uri]
    );
    const leadId = antes.lead_id;
    const anotar = (type, data) => leadId && registrarEvento({ leadId, type, data: { evento: nome, inicio, ...data } });
    if (cancelada) { anotar('meeting_canceled', { motivo: r.cancelReason || null }); return 'cancelada'; }
    if (antes.start_time === inicio) return null;
    if (antes.start_time === SEM_HORARIO) { anotar('meeting_time_set'); return 'horario'; }
    anotar('meeting_rescheduled', { antes: antes.start_time });
    // Faltou e remarcou para depois: a reunião volta a valer e o lead sai do no-show
    if (Date.parse(inicio) > Date.now()) run('UPDATE calendly_events SET no_show = 0 WHERE uri = ?', [uri]);
    const falta = leadId && get('SELECT noshow_since FROM leads WHERE id = ?', [leadId])?.noshow_since;
    if (falta && inicio > falta) sairDoNoShow(leadId, { motivo: 'reagendou', etapaReuniaoId: etapaReuniao(), dados: { inicio } });
    return 'remarcada';
  });
}

let rodando = null;
let ultimaVolta = 0;

/** Pergunta ao Yay! Forms o dia e a hora das reservas. Chamadas ao mesmo tempo esperam a que já está rodando. */
export function conferirReservas() {
  rodando ||= conferir().finally(() => { rodando = null; });
  return rodando;
}

async function conferir() {
  ultimaVolta = Date.now();
  const resumo = { horarios: 0, remarcadas: 0, canceladas: 0, nao_encontradas: 0 };
  const reservas = reservasParaConferir();
  if (!tokenYay() || !reservas.length) return resumo;
  try {
    for (let i = 0; i < reservas.length; i += POR_CONSULTA) {
      const lote = reservas.slice(i, i + POR_CONSULTA);
      const { data } = await chamarYay(`/calendar-bookings?ids=${lote.map((r) => encodeURIComponent(r.codigo_reserva)).join(',')}`);
      if (!Array.isArray(data)) throw new ErroYay(502, 'O Yay! Forms respondeu os agendamentos num formato que o CRM não conhece.');
      const porCodigo = new Map(data.filter(Boolean).map((r) => [r.id, r]));
      for (const { uri, codigo_reserva: codigo, ambiente_id: ambienteId } of lote) {
        const r = porCodigo.get(codigo);
        if (!r) { resumo.nao_encontradas++; continue; }
        const mudou = noAmbiente(ambienteId, () => aplicarReserva(uri, r));
        if (mudou === 'horario') { resumo.horarios++; avisarReserva(uri); }
        if (mudou === 'remarcada') resumo.remarcadas++;
        if (mudou === 'cancelada') resumo.canceladas++;
      }
    }
    salvarEstado('yayforms', { reunioes_em: agora(), reunioes_erro: null, reunioes_resumo: resumo });
    if (resumo.horarios || resumo.remarcadas || resumo.canceladas) {
      console.log(`[yayforms] reuniões do formulário: ${resumo.horarios} com horário, ${resumo.remarcadas} remarcada(s), ${resumo.canceladas} cancelada(s)`);
    }
    return resumo;
  } catch (err) {
    const mensagem = err.status === 401 || err.status === 404
      ? 'O Yay! Forms não deixou o CRM ler os agendamentos com este token. Gere um token novo com o usuário dono do formulário.'
      : err.message;
    salvarEstado('yayforms', { reunioes_erro: mensagem });
    console.error('[yayforms] não consegui ler os agendamentos:', mensagem);
    throw new ErroYay(err.status === 401 || err.status === 404 ? 400 : 502, mensagem);
  }
}

/** Reservas que esperaram o horário e ele não chegou: avisa a Alice e os celulares assim mesmo */
export function avisarAtrasadas(agoraMs = Date.now()) {
  const lista = semAmbiente(() => all(
    "SELECT uri FROM calendly_events WHERE origem = 'yayforms' AND avisado_em IS NULL AND status = 'active' AND created_at < ?", [iso(agoraMs - ESPERA_HORARIO)]
  ));
  return lista.filter((r) => avisarReserva(r.uri)).length;
}

/** Alguém agendou pelo formulário: com token, vai buscar o horário; sem ele, avisa já */
export function aoReservar(uri) {
  if (!tokenYay()) { avisarReserva(uri); return; }
  for (const ms of CONFERIR_APOS) setTimeout(() => conferirReservas().catch(() => {}), ms).unref();
}

/** Volta do relógio (a cada minuto): confere a cada 5 min, ou já se alguém agendou há pouco e o horário não chegou */
export async function voltaDoRelogio() {
  const esperando = reservasParaConferir().some((r) => !r.start_time && Date.now() - Date.parse(r.booked_at) < RESERVA_RECENTE);
  if (esperando || Date.now() - ultimaVolta >= INTERVALO) await conferirReservas().catch(() => {}); // o erro já foi para os Logs e para a tela
  avisarAtrasadas();
}

/** Resumo para a tela */
export function statusDasReunioes() {
  const e = lerEstado('yayforms');
  return semAmbiente(() => ({
    ultima: e.reunioes_em || null,
    erro: e.reunioes_erro || null,
    sem_horario: get(
      "SELECT count(*) AS n FROM calendly_events WHERE origem = 'yayforms' AND status = 'active' AND no_show = 0 AND start_time = '' AND COALESCE(booked_at, created_at) >= ?",
      [limiteDaReserva()]
    ).n,
    futuras: get("SELECT count(*) AS n FROM calendly_events WHERE origem = 'yayforms' AND status = 'active' AND start_time > ?", [agora()]).n,
  }));
}
