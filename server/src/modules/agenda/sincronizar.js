// Google Agenda → reservas do Yay! Forms: acha o evento de cada reserva e traz dia, hora e link do Meet; depois acompanha
// remarcações e cancelamentos. Evento que não é de uma reserva do formulário é ignorado: a agenda é pessoal, e o CRM não
// cria lead nem guarda nada dela.
import { get, all, run, tx, agora } from '../../db.js';
import { noAmbiente, semAmbiente, estadoPorAmbiente } from '../../ambiente.js';
import { registrarEvento } from '../../events.js';
import { normalizarEmail } from '../../util.js';
import { etapaReuniao, sairDoNoShow } from '../leads/service.js';
import { SEM_HORARIO } from '../reunioes/horario.js';
import { avisarReserva } from '../reunioes/reservas.js';
import { listarEventos } from './google.js';
import { agendaLigada, anotar } from './conta.js';

const MIN = 60000;
const DIA = 86400000;
const DIAS_PARA_FRENTE = 180;
const MAX_DIAS_PARA_TRAS = 60;
// O evento nasce junto com a reserva. A folga cobre a agenda que ficou um tempo sem sincronizar no Yay! Forms.
const CRIADO_ANTES = 2 * 60 * MIN;
const CRIADO_DEPOIS = 2 * DIA;
// E-mail do formulário igual ao do dono da agenda (teste interno): ele está em todos os eventos, então só o horário separa
const FOLGA_DO_DONO = 10 * MIN;

const iso = (d) => { const t = Date.parse(d || ''); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

/** Reservas do formulário que ainda não têm evento ligado (de qualquer ambiente: o lead pode ter sido distribuído) */
export function reservasPendentes() {
  return semAmbiente(() => all(
    `SELECT uri, lead_id, invitee_email, booked_at, yay_response_id, codigo_reserva FROM calendly_events
      WHERE origem = 'yayforms' AND google_id IS NULL AND status = 'active' AND start_time = '' AND booked_at >= ? ORDER BY booked_at`,
    [new Date(Date.now() - MAX_DIAS_PARA_TRAS * DIA).toISOString()]
  ));
}

/** O que o evento diz sobre quem agendou */
function pistas(ev) {
  const texto = JSON.stringify([ev.summary, ev.description, ev.location, ev.extendedProperties]).toLowerCase();
  const donos = new Set([ev.organizer?.email, ev.creator?.email, ...(ev.attendees || []).filter((a) => a.self || a.organizer).map((a) => a.email)].map(normalizarEmail).filter(Boolean));
  const convidados = new Set((ev.attendees || []).filter((a) => !a.self && !a.organizer && !a.resource).map((a) => normalizarEmail(a.email)).filter(Boolean));
  return { texto, donos, convidados };
}

/**
 * Liga eventos a reservas. Primeiro pelo código da reserva ou da resposta escrito no evento; senão pelo e-mail do
 * formulário, ficando com o evento criado mais perto do agendamento. Devolve [{ reserva, evento }].
 */
export function casar(eventos, reservas) {
  const pares = [];
  for (const evento of eventos) {
    const inicio = Date.parse(evento.start?.dateTime || '');
    if (!Number.isFinite(inicio)) continue; // dia inteiro (feriado, aniversário) nunca é reunião marcada
    const { texto, donos, convidados } = pistas(evento);
    for (const reserva of reservas) {
      const exato = [reserva.codigo_reserva, reserva.yay_response_id].some((c) => c && texto.includes(String(c).toLowerCase()));
      const distancia = Date.parse(evento.created || '') - Date.parse(reserva.booked_at);
      if (!exato) {
        const email = normalizarEmail(reserva.invitee_email);
        if (!email || !Number.isFinite(distancia) || inicio < Date.parse(reserva.booked_at)) continue;
        const doDono = donos.has(email);
        if (!doDono && !convidados.has(email) && !texto.includes(email)) continue;
        if (doDono ? Math.abs(distancia) > FOLGA_DO_DONO : distancia < -CRIADO_ANTES || distancia > CRIADO_DEPOIS) continue;
      }
      pares.push({ reserva, evento, ordem: [exato ? 0 : 1, evento.status === 'cancelled' ? 1 : 0, Math.abs(distancia) || 0] });
    }
  }
  pares.sort((a, b) => a.ordem[0] - b.ordem[0] || a.ordem[1] - b.ordem[1] || a.ordem[2] - b.ordem[2]);
  const usados = new Set();
  return pares.filter(({ reserva, evento }) => {
    if (usados.has(reserva.uri) || usados.has(evento.id)) return false;
    usados.add(reserva.uri).add(evento.id);
    return true;
  });
}

const linkDaReuniao = (ev) => [ev.hangoutLink, ev.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri, ev.location]
  .find((l) => /^https:\/\/\S+$/.test(l || '')) || null;

/** Grava na reunião o que o evento diz agora. Devolve 'horario' | 'remarcada' | 'cancelada' | 'atualizada' | null (nada mudou). */
export function aplicarEvento(uri, ev) {
  return tx(() => {
    const antes = get('SELECT * FROM calendly_events WHERE uri = ?', [uri]);
    if (!antes || (antes.google_id && antes.remote_updated_at === ev.updated)) return null;
    const leadId = antes.lead_id;
    const status = ev.status === 'cancelled' ? 'canceled' : 'active';
    const inicio = iso(ev.start?.dateTime) || antes.start_time; // evento cancelado pode vir sem horário
    const nome = String(ev.summary || '').trim().slice(0, 200) || antes.event_name;
    run(
      'UPDATE calendly_events SET google_id = ?, event_name = ?, start_time = ?, end_time = ?, status = ?, join_url = ?, remote_updated_at = ?, updated_at = ? WHERE uri = ?',
      [ev.id, nome, inicio, iso(ev.end?.dateTime) || antes.end_time, status, linkDaReuniao(ev) || antes.join_url, ev.updated || null, agora(), uri]
    );
    const dados = { evento: nome, inicio };
    const anotarNoLead = (type, data) => leadId && registrarEvento({ leadId, type, data });
    if (status === 'canceled') {
      if (antes.status === 'canceled') return null;
      anotarNoLead('meeting_canceled', dados);
      return 'cancelada';
    }
    if (antes.start_time === SEM_HORARIO) {
      anotarNoLead('meeting_time_set', dados);
      return 'horario';
    }
    if (antes.start_time === inicio) return 'atualizada';
    anotarNoLead('meeting_rescheduled', { ...dados, antes: antes.start_time });
    // Faltou e remarcou para depois: a reunião volta a valer e o lead sai do no-show
    const falta = leadId && get('SELECT noshow_since FROM leads WHERE id = ?', [leadId])?.noshow_since;
    if (Date.parse(inicio) > Date.now()) run('UPDATE calendly_events SET no_show = 0 WHERE uri = ?', [uri]);
    if (falta && inicio > falta) sairDoNoShow(leadId, { motivo: 'reagendou', etapaReuniaoId: etapaReuniao(), dados: { inicio } });
    return 'remarcada';
  });
}

const RODANDO = estadoPorAmbiente(null);

/** Lê a agenda deste ambiente. Chamadas ao mesmo tempo esperam a que já está rodando. */
export function sincronizarAgenda() {
  return RODANDO.get() || RODANDO.set(sincronizar().finally(() => { RODANDO.set(null); }));
}

async function sincronizar() {
  const agenda = agendaLigada();
  if (!agenda) return { desligada: true };
  try {
    const reservas = reservasPendentes();
    const desde = Math.min(Date.now() - 2 * DIA, ...reservas.map((r) => Date.parse(r.booked_at)));
    const eventos = await listarEventos(agenda.conta, agenda.agendaId, { desde: iso(new Date(desde)), ate: iso(new Date(Date.now() + DIAS_PARA_FRENTE * DIA)) });
    const resumo = { horarios: 0, remarcadas: 0, canceladas: 0, analisados: eventos.length };
    const contar = { horario: 'horarios', remarcada: 'remarcadas', cancelada: 'canceladas' };
    const aplicar = (uri, ev) => {
      const ambienteId = semAmbiente(() => get('SELECT ambiente_id FROM calendly_events WHERE uri = ?', [uri]))?.ambiente_id;
      const r = noAmbiente(ambienteId, () => aplicarEvento(uri, ev));
      if (contar[r]) resumo[contar[r]]++;
      if (r === 'horario') avisarReserva(uri);
    };
    const livres = [];
    for (const ev of eventos) {
      const ligada = semAmbiente(() => get('SELECT uri FROM calendly_events WHERE google_id = ?', [ev.id]));
      if (ligada) aplicar(ligada.uri, ev);
      else livres.push(ev);
    }
    for (const { reserva, evento } of casar(livres, reservas)) aplicar(reserva.uri, evento);
    anotar({ ultima_sincronizacao: agora(), ultimo_erro: null, ultimo_resumo: resumo });
    if (resumo.horarios || resumo.remarcadas || resumo.canceladas) {
      console.log(`[agenda] ${resumo.horarios} reunião(ões) com horário, ${resumo.remarcadas} remarcada(s), ${resumo.canceladas} cancelada(s)`);
    }
    return resumo;
  } catch (err) {
    anotar({ ultimo_erro: err.message, ultima_tentativa: agora() });
    console.error('[agenda] erro na sincronização:', err.message);
    throw err;
  }
}
