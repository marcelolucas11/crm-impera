// Módulo Google Agenda: dá dia, hora e link às reuniões marcadas pelo próprio Yay! Forms (o webhook só diz que a pessoa agendou).
// Só leitura, com uma conta de serviço do Google. Sem a agenda ligada, a reserva continua valendo, só que sem horário.
import { all } from '../../db.js';
import { config } from '../../config.js';
import { aoAcontecer } from '../../ganchos.js';
import { paraCadaAmbiente, paraCadaAmbienteSync, semAmbiente, estadoPorAmbiente } from '../../ambiente.js';
import { exigirLogin, exigirConfigAmbiente } from '../auth/middleware.js';
import { avisarReserva } from '../reunioes/reservas.js';
import { guardarChave, ligarAgenda, desligarAgenda, montarStatus, agendaLigada } from './conta.js';
import { sincronizarAgenda, reservasPendentes } from './sincronizar.js';

const MIN = 60000;
// Com a agenda ligada, a Alice e a notificação esperam o horário chegar por este tempo; depois vão sem ele
const ESPERA_HORARIO = 5 * MIN;
const RESERVA_RECENTE = 60 * MIN;
const CONFERIR_APOS = [5000, 30000]; // o evento aparece no Google logo depois do envio do formulário

let relogio = null;
let desinscrever = null;
const ULTIMA_VOLTA = estadoPorAmbiente(0);

function algumaAgendaLigada() {
  let sim = false;
  paraCadaAmbienteSync(() => { sim ||= Boolean(agendaLigada()); });
  return sim;
}

async function rodar({ forcar = false } = {}) {
  const recente = reservasPendentes().some((r) => Date.now() - Date.parse(r.booked_at) < RESERVA_RECENTE);
  await paraCadaAmbiente(async () => {
    if (!agendaLigada()) return;
    const venceu = Date.now() - ULTIMA_VOLTA.get() >= config.agenda.intervaloMin * MIN - 5000;
    if (!forcar && !venceu && !recente) return;
    ULTIMA_VOLTA.set(Date.now());
    await sincronizarAgenda().catch(() => {}); // o erro já foi para os Logs e para a tela
  });
}

/** Reservas que esperaram o horário e ele não chegou: avisa assim mesmo */
export function avisarAtrasadas(agoraMs = Date.now()) {
  const limite = new Date(agoraMs - ESPERA_HORARIO).toISOString();
  const lista = semAmbiente(() => all("SELECT uri FROM calendly_events WHERE origem = 'yayforms' AND avisado_em IS NULL AND status = 'active' AND created_at < ?", [limite]));
  return lista.filter((r) => avisarReserva(r.uri)).length;
}

/** Alguém agendou pelo formulário: com agenda ligada, vai buscar o horário; sem ela, avisa já */
export function aoReservar({ uri }) {
  if (!algumaAgendaLigada()) { avisarReserva(uri); return; }
  for (const ms of CONFERIR_APOS) setTimeout(() => rodar({ forcar: true }).catch(() => {}), ms).unref();
}

export default {
  name: 'agenda',
  register(app) {
    const responder = (fn) => async (req, res) => {
      try { res.json(await fn(req)); } catch (err) { res.status([400, 502].includes(err.status) ? err.status : 500).json({ erro: err.message }); }
    };
    app.get('/api/agenda/status', exigirLogin, exigirConfigAmbiente, responder(() => montarStatus()));
    app.post('/api/agenda/chave', exigirLogin, exigirConfigAmbiente, responder((req) => ({ ok: true, email_servico: guardarChave(req.body?.chave) })));
    app.post('/api/agenda/ligar', exigirLogin, exigirConfigAmbiente, responder(async (req) => {
      await ligarAgenda(req.body?.agenda_id);
      return { ok: true, resumo: await sincronizarAgenda() };
    }));
    app.post('/api/agenda/sincronizar', exigirLogin, exigirConfigAmbiente, responder(async () => ({ ok: true, resumo: await sincronizarAgenda() })));
    app.delete('/api/agenda', exigirLogin, exigirConfigAmbiente, responder(() => { desligarAgenda(); return { ok: true }; }));
  },
  start() {
    desinscrever = aoAcontecer('yayforms:reservou', aoReservar);
    const volta = () => rodar().then(() => avisarAtrasadas()).catch((err) => console.error('[agenda]', err.message));
    setTimeout(volta, 6000).unref();
    relogio = setInterval(volta, MIN);
    relogio.unref();
  },
  stop() {
    if (relogio) clearInterval(relogio);
    desinscrever?.();
  },
};
