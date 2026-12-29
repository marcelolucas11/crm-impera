// Reserva sem horário: a pessoa agendou pelo Yay! Forms, mas o webhook não traz o dia nem a hora. Até o Yay! Forms
// informar pela API, a reunião fica com o início vazio (ver a migração 037 e yayforms/agendamentos.js).
import { get } from '../../db.js';

export const SEM_HORARIO = '';
// Depois disso a reunião já deve ter acontecido: a reserva deixa de contar como "tem reunião marcada"
export const RESERVA_VALE_DIAS = 15;

export const limiteDaReserva = (agoraMs = Date.now()) => new Date(agoraMs - RESERVA_VALE_DIAS * 86400000).toISOString();

/** Reserva ativa e recente do lead que ainda não tem dia e hora, ou null */
export function reservaSemHorario(leadId) {
  return get(
    `SELECT uri, booked_at FROM calendly_events
      WHERE lead_id = ? AND status = 'active' AND no_show = 0 AND start_time = '' AND COALESCE(booked_at, created_at) >= ?
      ORDER BY booked_at DESC LIMIT 1`,
    [leadId, limiteDaReserva()]
  ) || null;
}
