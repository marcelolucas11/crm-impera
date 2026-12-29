// Reunião marcada pelo próprio Yay! Forms: o webhook só traz o código da reserva; o dia e a hora vêm do Google Agenda.
// Webhook e agenda no formato real, com dados inventados.
import { prepararBanco, limparBanco } from './ajuda.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

process.env.YAYFORMS_WEBHOOK_TOKEN = 'token-do-teste-123456';
// Google de mentira: entrega um token e a lista de eventos do teste
const google = { eventos: [], pedidos: [], status: 200, corpo: null };
const servidorGoogle = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (b) => { corpo += b; }).on('end', () => {
    google.pedidos.push({ url: req.url, corpo, auth: req.headers.authorization });
    const token = req.url.startsWith('/token');
    res.writeHead(token ? 200 : google.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(token ? { access_token: 'acesso-teste', expires_in: 3600 } : google.corpo || { items: google.eventos }));
  });
}).listen(0, '127.0.0.1');
await new Promise((ok) => servidorGoogle.once('listening', ok));
const enderecoGoogle = `http://127.0.0.1:${servidorGoogle.address().port}`;
process.env.AGENDA_API_URL = `${enderecoGoogle}/calendar/v3`;
process.env.AGENDA_TOKEN_URL = `${enderecoGoogle}/token`;

const db = await prepararBanco();
const express = (await import('express')).default;
const yay = await import('../src/modules/yayforms/index.js');
const agenda = await import('../src/modules/agenda/index.js');
const conta = await import('../src/modules/agenda/conta.js');
const { esquecerTokens } = await import('../src/modules/agenda/google.js');
const { sincronizarAgenda, casar } = await import('../src/modules/agenda/sincronizar.js');
const { recuperarReservasAntigas } = await import('../src/modules/reunioes/reservas.js');
const { listarReunioes, listarSemHorario } = await import('../src/modules/reunioes/index.js');
const { montarAvisoReuniao } = await import('../src/modules/notificacoes/envio.js');
const { dadosDoFormulario } = await import('../src/modules/ia/formulario.js');
const { textoDoFormulario } = await import('../src/modules/ia/prompt.js');
const { lembretesVencidos } = await import('../src/modules/ia/lembretes.js');
const { sinaisFixos, corteDaProva } = await import('../src/modules/organizador/etapas.js');
const { calcularEstatisticas } = await import('../src/modules/estatisticas/index.js');
const { buscarLead, marcarNoShow } = await import('../src/modules/leads/service.js');
const { aoAcontecer, limparGanchos } = await import('../src/ganchos.js');

const app = express();
app.use(express.json());
const calado = console.log;
const erros = console.error;
console.log = () => {};
yay.default.register(app);
const servidor = app.listen(0, '127.0.0.1');
await new Promise((ok) => servidor.once('listening', ok));
test.after(() => { servidor.close(); servidorGoogle.close(); console.log = calado; console.error = erros; });

const etapas = db.all("SELECT id FROM stages WHERE kind = 'open' ORDER BY position, id");
db.run('UPDATE stages SET role = NULL');
db.run("UPDATE stages SET role = 'entrada' WHERE id = ?", [etapas[0].id]);
db.run("UPDATE stages SET role = 'reuniao' WHERE id = ?", [etapas[1].id]);

const HORA = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const hex = (n) => `80d0bdbe3cc98462${String(n).padStart(8, '0')}`;
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const CHAVE = JSON.stringify({ type: 'service_account', client_email: 'robo@projeto.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const DONO = 'agenda@empresa.com';

let seq = 0;
let agendou = [];
function resposta({ email = null, codigo, completo = true, enviado = Date.now(), id = null } = {}) {
  seq++;
  return {
    response: {
      id: id || `6b3343a6${String(seq).padStart(16, '0')}`, formId: '6a3063b9000000000000aaaa', aiFeedback: null, variables: { score: 0 },
      startedAt: iso(enviado - 90000), createdAt: iso(enviado - 120000), ...(completo ? { submittedAt: iso(enviado).replace('Z', '000Z') } : {}),
      answers: {
        a1: { fieldTitle: 'Qual seu nicho?', content: ['Rifas'] },
        a2: { fieldTitle: 'Qual seu WhatsApp?', content: `+55479${String(20000000 + seq)}` },
        a3: { fieldTitle: 'Qual seu nome?', content: `Pessoa ${seq}` },
        a4: { fieldTitle: 'Qual seu melhor e-mail?', content: email || `pessoa${seq}@teste.com` },
        a5: { fieldTitle: 'Escolha um horário que funcione para você', content: codigo === undefined ? hex(seq) : codigo },
        a6: { fieldTitle: 'Reunião marcada! ✅', content: null },
      },
    },
  };
}
async function enviar(body) {
  const r = await fetch(`http://127.0.0.1:${servidor.address().port}/webhooks/yayforms/${process.env.YAYFORMS_WEBHOOK_TOKEN}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return (await r.json()).lead_id;
}
const evento = (n, { email, inicio = Date.now() + 48 * HORA, criado = Date.now(), ...extra } = {}) => ({
  id: `evt${n}`, status: 'confirmed', created: iso(criado), updated: iso(criado), summary: 'Diagnóstico Impera', hangoutLink: 'https://meet.google.com/abc-defg-hij',
  organizer: { email: DONO, self: true }, creator: { email: DONO, self: true },
  start: { dateTime: iso(inicio).replace('.000Z', 'Z') }, end: { dateTime: iso(inicio + HORA / 2) },
  attendees: [{ email: DONO, self: true, organizer: true }, ...(email ? [{ email }] : [])], ...extra,
});
const reuniaoDe = (leadId) => db.get('SELECT * FROM calendly_events WHERE lead_id = ?', [leadId]);
const ligar = () => { conta.guardarChave(CHAVE); conta.anotar({ agenda_id: DONO }); };

beforeEach(async () => {
  await limparBanco();
  db.run('DELETE FROM webhook_events');
  db.run('DELETE FROM calendly_events');
  Object.assign(google, { eventos: [], pedidos: [], status: 200, corpo: null });
  esquecerTokens();
  limparGanchos();
  agendou = [];
  aoAcontecer('calendly:agendou', (d) => { agendou.push(d); });
  aoAcontecer('yayforms:reservou', agenda.aoReservar);
});

test('horário escolhido no formulário vira reunião no CRM, mesmo sem o Google Agenda', async () => {
  const id = await enviar(resposta());
  const lead = buscarLead(id);
  assert.equal(lead.meetings_active, 1);
  assert.equal(lead.meetings_sem_horario, 1);
  assert.equal(lead.next_meeting_at, null);
  assert.equal(lead.last_meeting_at, null);
  assert.equal(lead.stage_id, etapas[1].id, 'vai para a etapa de reuniões');
  assert.equal(lead.respostas.find((r) => /horário/.test(r.pergunta)).resposta, 'Horário escolhido', 'o código não aparece no cartão');
  assert.doesNotMatch(db.get('SELECT extra FROM leads WHERE id = ?', [id]).extra, /80d0bdbe/);
  const r = reuniaoDe(id);
  assert.equal(r.origem, 'yayforms');
  assert.match(r.codigo_reserva, /^80d0bdbe/);
  assert.equal(r.invitee_email, lead.email);
  assert.deepEqual(agendou.map((d) => d.leadId), [id], 'avisa a Alice e as notificações na hora');
  assert.equal(listarSemHorario()[0].lead_id, id);
  assert.equal(listarReunioes().length, 0, 'sem dia e hora não entra na agenda por dia');
  assert.equal(calcularEstatisticas({ dias: 7 }).funil_forms.completaram_e_agendaram, 1);
});

test('a Alice sabe que agendou e não inventa horário; lembrete não sai', async () => {
  const id = await enviar(resposta());
  const f = dadosDoFormulario(id, {});
  assert.equal(f.situacao, 'completo_com_reuniao');
  assert.match(textoDoFormulario(f), /já agendou pelo formulário/);
  assert.match(textoDoFormulario(f), /não invente o horário/);
  assert.doesNotMatch(textoDoFormulario(f), /80d0bdbe/);
  assert.deepEqual(lembretesVencidos(), []);
  assert.match(montarAvisoReuniao({ leadId: id }).corpo, /dia e hora ainda não chegaram/);
});

test('campo vazio ou formulário pela metade não é reunião', async () => {
  const semHorario = await enviar(resposta({ codigo: null }));
  assert.equal(buscarLead(semHorario).meetings_active, 0);
  assert.equal(dadosDoFormulario(semHorario, {}).situacao, 'completo_sem_reuniao');
  // Parcial: o Yay! Forms só segura o horário. Quando a mesma resposta chega completa, vira reunião.
  const parcial = resposta({ completo: false });
  const id = await enviar(parcial);
  assert.equal(buscarLead(id).meetings_active, 0);
  parcial.response.submittedAt = iso(Date.now());
  assert.equal(await enviar(parcial), id);
  assert.equal(buscarLead(id).meetings_active, 1);
});

test('o mesmo webhook de novo não duplica nem avisa outra vez', async () => {
  const body = resposta();
  const id = await enviar(body);
  await enviar(body);
  assert.equal(db.get('SELECT count(*) n FROM calendly_events').n, 1);
  assert.equal(agendou.length, 1);
  assert.equal(db.get("SELECT count(*) n FROM lead_events WHERE lead_id = ? AND type = 'meeting_scheduled'", [id]).n, 1);
});

test('quem já era lead e agenda por uma resposta nova também ganha a reunião', async () => {
  const id = await enviar(resposta({ email: 'ana@teste.com', codigo: null }));
  assert.equal(await enviar(resposta({ email: 'ana@teste.com' })), id);
  assert.equal(buscarLead(id).meetings_sem_horario, 1);
});

test('Google Agenda: traz dia, hora e link pelo e-mail e só então avisa', async () => {
  ligar();
  const id = await enviar(resposta({ email: 'joao@teste.com' }));
  assert.equal(agendou.length, 0, 'com a agenda ligada, espera o horário');
  const inicio = Math.ceil((Date.now() + 48 * HORA) / 60000) * 60000;
  google.eventos = [evento('outro', { email: 'cliente@outro.com' }), evento(1, { email: 'Joao@Teste.com', inicio }), { id: 'feriado', status: 'confirmed', start: { date: '2027-01-01' }, created: iso(Date.now()) }];
  assert.equal((await sincronizarAgenda()).horarios, 1);
  const r = reuniaoDe(id);
  assert.equal(r.start_time, iso(inicio), 'no mesmo formato das reuniões do Calendly');
  assert.equal(r.join_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(r.event_name, 'Diagnóstico Impera');
  assert.equal(buscarLead(id).next_meeting_at, iso(inicio));
  assert.equal(buscarLead(id).meetings_sem_horario, 0);
  assert.deepEqual(agendou.map((d) => d.inicio), [iso(inicio)]);
  assert.equal(listarReunioes()[0].lead_id, id);
  assert.equal(db.get('SELECT count(*) n FROM leads').n, 1, 'eventos pessoais não viram lead');
  assert.equal(db.get('SELECT count(*) n FROM calendly_events').n, 1);
  // Só leitura, e a chave não vai na URL
  const pedido = google.pedidos.find((p) => p.url.includes('/calendars/'));
  assert.equal(pedido.auth, 'Bearer acesso-teste');
  const jwt = new URLSearchParams(google.pedidos[0].corpo).get('assertion').split('.')[1];
  assert.match(Buffer.from(jwt, 'base64url').toString(), /calendar\.events\.readonly/);
  // De novo, sem mudança: nada acontece
  assert.equal((await sincronizarAgenda()).horarios, 0);
  assert.equal(agendou.length, 1);
});

test('remarcou e cancelou no Yay! Forms: o CRM acompanha', async () => {
  ligar();
  const id = await enviar(resposta({ email: 'bia@teste.com' }));
  google.eventos = [evento(2, { email: 'bia@teste.com' })];
  await sincronizarAgenda();
  const novo = Date.now() + 72 * HORA;
  google.eventos = [evento(2, { email: 'bia@teste.com', inicio: novo, updated: iso(Date.now() + 1000) })];
  assert.equal((await sincronizarAgenda()).remarcadas, 1);
  assert.equal(buscarLead(id).next_meeting_at, iso(novo));
  google.eventos = [{ id: 'evt2', status: 'cancelled', updated: iso(Date.now() + 2000) }];
  assert.equal((await sincronizarAgenda()).canceladas, 1);
  assert.equal(buscarLead(id).meetings_active, 0);
  assert.equal(buscarLead(id).meetings_canceled, 1);
  assert.deepEqual(db.all("SELECT type FROM lead_events WHERE lead_id = ? AND type LIKE 'meeting%' ORDER BY id", [id]).map((e) => e.type),
    ['meeting_scheduled', 'meeting_time_set', 'meeting_rescheduled', 'meeting_canceled']);
});

test('casar: código no evento vale mais; com o mesmo e-mail, fica o criado mais perto', () => {
  const agora = Date.now();
  const reserva = (n, email, em) => ({ uri: `r${n}`, invitee_email: email, booked_at: iso(em), yay_response_id: hex(900 + n), codigo_reserva: hex(n) });
  const ids = (evs, rs) => casar(evs, rs).map((p) => `${p.reserva.uri}=${p.evento.id}`).sort();
  // Mesma pessoa agendou duas vezes
  assert.deepEqual(ids(
    [evento('b', { email: 'x@t.com', criado: agora + 1000 }), evento('a', { email: 'x@t.com', criado: agora - 6 * HORA })],
    [reserva(1, 'x@t.com', agora - 6 * HORA), reserva(2, 'x@t.com', agora)],
  ), ['r1=evta', 'r2=evtb']);
  // Código da reserva na descrição, com outro e-mail
  assert.deepEqual(ids([evento('c', { email: 'outro@t.com', description: `Reserva ${hex(3)}` })], [reserva(3, 'x@t.com', agora)]), ['r3=evtc']);
  // Evento antigo com o mesmo contato, ou que começa antes do agendamento, não é a reserva
  assert.deepEqual(ids([evento('d', { email: 'x@t.com', criado: agora - 10 * 24 * HORA })], [reserva(4, 'x@t.com', agora)]), []);
  assert.deepEqual(ids([evento('e', { email: 'x@t.com', inicio: agora - HORA })], [reserva(5, 'x@t.com', agora)]), []);
  // Teste interno com o e-mail do dono da agenda: só o evento criado na mesma hora
  assert.deepEqual(ids([evento('f', { criado: agora - 3 * HORA }), evento('g', { criado: agora + 5000 })], [reserva(6, DONO, agora)]), ['r6=evtg']);
});

test('horário não chegou em 5 minutos: a Alice e os celulares são avisados assim mesmo, uma vez', async () => {
  ligar();
  const id = await enviar(resposta());
  assert.equal(agenda.avisarAtrasadas(), 0);
  assert.equal(agenda.avisarAtrasadas(Date.now() + 6 * 60000), 1);
  assert.equal(agenda.avisarAtrasadas(Date.now() + 6 * 60000), 0);
  assert.equal(agendou[0].leadId, id);
});

test('respostas recebidas antes desta versão são recuperadas em silêncio', async () => {
  const body = resposta();
  const id = await enviar(body);
  // Como ficava na versão anterior: sem reunião e com o código nas respostas
  db.run('DELETE FROM calendly_events');
  db.run('UPDATE leads SET stage_id = ?, extra = replace(extra, ?, ?) WHERE id = ?', [etapas[0].id, 'Horário escolhido', body.response.answers.a5.content, id]);
  agendou = [];
  assert.equal(recuperarReservasAntigas(), 1);
  assert.equal(recuperarReservasAntigas(), 0, 'pode repetir');
  assert.equal(buscarLead(id).meetings_sem_horario, 1);
  assert.equal(buscarLead(id).stage_id, etapas[1].id);
  assert.doesNotMatch(db.get('SELECT extra FROM leads WHERE id = ?', [id]).extra, /80d0bdbe/);
  assert.equal(agendou.length, 0);
  assert.equal(agenda.avisarAtrasadas(Date.now() + 6 * 60000), 0);
});

test('organizador: a reserva vale como reunião agendada, mas link do Meet não prova reunião feita sem saber o horário', async () => {
  const id = await enviar(resposta());
  assert.equal(sinaisFixos(id).reuniao.motivo, 'Reunião agendada');
  assert.ok(corteDaProva(id) > iso(Date.now() + 365 * 24 * HORA));
});

test('"Não compareceu" em quem só tem reserva sem horário', async () => {
  const id = await enviar(resposta());
  db.tx(() => marcarNoShow(id, null));
  assert.equal(reuniaoDe(id).no_show, 1);
  assert.equal(buscarLead(id).meetings_sem_horario, 0);
  // Agendou de novo pelo formulário: sai do no-show
  const email = buscarLead(id).email;
  assert.equal(await enviar(resposta({ email, enviado: Date.now() + 1000 })), id);
  assert.equal(buscarLead(id).noshow_since, null);
});

test('ligar a agenda: chave cifrada, erros em português e nada secreto na tela', async () => {
  console.error = () => {};
  assert.throws(() => conta.guardarChave('{"type":"outra"}'), /conta de serviço/);
  assert.throws(() => conta.guardarChave('isto não é json'), /conta de serviço/);
  await assert.rejects(conta.ligarAgenda(DONO), /Cole primeiro a chave/);
  assert.equal(conta.guardarChave(CHAVE), 'robo@projeto.iam.gserviceaccount.com');
  assert.equal(conta.montarStatus().ligada, false, 'só liga depois de conferir a agenda');
  Object.assign(google, { status: 404, corpo: { error: { code: 404 } } });
  await assert.rejects(conta.ligarAgenda(DONO), /compartilhada com robo@projeto/);
  Object.assign(google, { status: 403, corpo: { error: { errors: [{ reason: 'accessNotConfigured' }] } } });
  await assert.rejects(conta.ligarAgenda(DONO), /Google Calendar API está desligada/);
  Object.assign(google, { status: 200, corpo: null });
  await conta.ligarAgenda(` ${DONO} `);
  const st = conta.montarStatus();
  assert.equal(st.ligada, true);
  assert.equal(st.agenda_id, DONO);
  const guardado = db.all("SELECT data FROM integration_state WHERE name LIKE 'agenda_google%'").map((l) => l.data).join('');
  assert.doesNotMatch(guardado + JSON.stringify(st), /PRIVATE KEY/);
  conta.desligarAgenda();
  assert.equal(conta.montarStatus().tem_chave, false);
  assert.deepEqual(await sincronizarAgenda(), { desligada: true });
});
