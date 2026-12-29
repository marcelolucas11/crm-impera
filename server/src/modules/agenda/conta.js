// Ligação com o Google Agenda. Cada ambiente liga a agenda dele. A chave fica cifrada no banco (cofre) e nunca volta para a tela.
import { get } from '../../db.js';
import { cifrar, decifrar } from '../../cofre.js';
import { config } from '../../config.js';
import { ambienteParaGravar } from '../../ambiente.js';
import { lerEstado, salvarEstado, substituirEstado } from '../../estado.js';
import { limiteDaReserva } from '../reunioes/horario.js';
import { ErroAgenda, lerArquivoDeChave, listarEventos } from './google.js';

const ESTADO = 'agenda_google';
const USO = 'agenda-google';
const dono = () => ambienteParaGravar() || '';

/** { conta: { email, chave }, agendaId } da agenda deste ambiente, ou null se não está ligada */
export function agendaLigada() {
  const e = lerEstado(ESTADO);
  if (!e.chave || !e.agenda_id) return null;
  const chave = decifrar(e.chave, USO, dono());
  return chave ? { conta: { email: e.email_servico, chave }, agendaId: e.agenda_id } : null;
}

/** 1º passo: guarda a chave. Devolve o e-mail com quem a agenda precisa ser compartilhada. */
export function guardarChave(bruto) {
  const { email, chave } = lerArquivoDeChave(bruto);
  salvarEstado(ESTADO, { chave: cifrar(chave, USO, dono()), email_servico: email, ultimo_erro: null });
  return email;
}

/** 2º passo: confere se dá para ler a agenda e só então liga */
export async function ligarAgenda(bruto) {
  const agendaId = String(bruto ?? '').trim();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(agendaId)) throw new ErroAgenda(400, 'O ID da agenda parece um e-mail. O da agenda principal é o próprio Gmail.');
  const e = lerEstado(ESTADO);
  const chave = e.chave ? decifrar(e.chave, USO, dono()) : null;
  if (!chave) throw new ErroAgenda(400, 'Cole primeiro a chave da conta de serviço.');
  const agora = Date.now();
  await listarEventos({ email: e.email_servico, chave }, agendaId, { desde: new Date(agora).toISOString(), ate: new Date(agora + 86400000).toISOString() });
  salvarEstado(ESTADO, { agenda_id: agendaId, ultimo_erro: null });
}

export const desligarAgenda = () => substituirEstado(ESTADO, {});
export const anotar = (dados) => salvarEstado(ESTADO, dados);

/** Resumo para a tela. Nunca inclui a chave. */
export function montarStatus() {
  const e = lerEstado(ESTADO);
  return {
    ligada: Boolean(agendaLigada()),
    tem_chave: Boolean(e.chave),
    chave_ilegivel: Boolean(e.chave) && !decifrar(e.chave, USO, dono()), // o SESSION_SECRET do servidor mudou
    email_servico: e.email_servico || null,
    agenda_id: e.agenda_id || null,
    intervalo_min: config.agenda.intervaloMin,
    ultima_sincronizacao: e.ultima_sincronizacao || null,
    ultimo_resumo: e.ultimo_resumo || null,
    ultimo_erro: e.ultimo_erro || null,
    sem_horario: get(
      "SELECT count(*) AS n FROM calendly_events WHERE origem = 'yayforms' AND status = 'active' AND no_show = 0 AND start_time = '' AND COALESCE(booked_at, created_at) >= ? AND amb_ok(ambiente_id)",
      [limiteDaReserva()]
    ).n,
    futuras: get(
      "SELECT count(*) AS n FROM calendly_events WHERE origem = 'yayforms' AND status = 'active' AND start_time > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND amb_ok(ambiente_id)"
    ).n,
  };
}
