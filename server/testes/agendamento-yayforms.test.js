// Reunião marcada pelo próprio Yay! Forms: o webhook só traz o código da reserva; o dia e a hora vêm da API do Yay! Forms.
// Webhook no formato real e API com os campos que o painel do Yay! Forms usa, com dados inventados.
import { prepararBanco, limparBanco } from './ajuda.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.YAYFORMS_WEBHOOK_TOKEN = 'token-do-teste-123456';
// Yay! Forms de mentira: responde a consulta das reservas pelo código
const api = { reservas: [], pedidos: [], status: 200, corpo: null };
const servidorApi = http.createServer((req, res) => {
  api.pedidos.push({ metodo: req.method, url: decodeURIComponent(req.url), auth: req.headers.authorization });
  const ids = (new URL(req.url, 'http://x').searchParams.get('ids') || '').split(',');
  res.writeHead(api.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(api.corpo || { data: api.reservas.filter((r) => ids.includes(r.id)) }));
}).listen(0, '127.0.0.1');
await new Promise((ok) => servidorApi.once('listening', ok));
process.env.YAYFORMS_API_URL = `http://127.0.0.1:${servidorApi.address().port}`;

const db = await prepararBanco();
const express = (await import('express')).default;
const yay = await import('../src/modules/yayforms/index.js');
const { config } = await import('../src/config.js');
const { conferirReservas, avisarAtrasadas, statusDasReunioes } = await import('../src/modules/yayforms/agendamentos.js');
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
test.after(() => { servidor.close(); servidorApi.close(); console.log = calado; console.error = erros; });

const etapas = db.all("SELECT id FROM stages WHERE kind = 'open' ORDER BY position, id");
db.run('UPDATE stages SET role = NULL');
db.run("UPDATE stages SET role = 'entrada' WHERE id = ?", [etapas[0].id]);
db.run("UPDATE stages SET role = 'reuniao' WHERE id = ?", [etapas[1].id]);

const HORA = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const hex = (n) => `80d0bdbe3cc98462${String(n).padStart(8, '0')}`;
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
// A reserva como o Yay! Forms devolve
const reserva = (codigo, { inicio = Date.now() + 48 * HORA, ...extra } = {}) => ({
  id: codigo, workspaceId: 'w1', formId: 'f1', status: 'confirmed', rescheduled: false, startAt: iso(inicio).replace('.000Z', '+00:00'), endAt: iso(inicio + HORA / 2),
  eventTypeTitle: 'Diagnóstico Impera', meetUrl: 'https://meet.google.com/abc-defg-hij', participants: [{ role: 'respondent', name: 'Pessoa' }], ...extra,
});
const codigoDe = (body) => body.response.answers.a5.content;
const reuniaoDe = (leadId) => db.get('SELECT * FROM calendly_events WHERE lead_id = ?', [leadId]);
const comToken = () => { config.yayforms.apiToken = 'token-da-api-de-teste'; };

beforeEach(async () => {
  await limparBanco();
  db.run('DELETE FROM webhook_events');
  db.run('DELETE FROM calendly_events');
  Object.assign(api, { reservas: [], pedidos: [], status: 200, corpo: null });
  config.yayforms.apiToken = '';
  limparGanchos();
  agendou = [];
  aoAcontecer('calendly:agendou', (d) => { agendou.push(d); });
});

test('horário escolhido no formulário vira reunião no CRM, mesmo sem o token da API', async () => {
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

test('com o token: pergunta ao Yay! Forms pelo código e só então avisa, já com dia, hora e link', async () => {
  comToken();
  const body = resposta();
  const id = await enviar(body);
  assert.equal(agendou.length, 0, 'espera o horário');
  const inicio = Math.ceil((Date.now() + 48 * HORA) / 1000) * 1000;
  api.reservas = [reserva(codigoDe(body), { inicio })];
  assert.equal((await conferirReservas()).horarios, 1);
  const r = reuniaoDe(id);
  assert.equal(r.start_time, iso(inicio), 'no mesmo formato das reuniões do Calendly');
  assert.equal(r.join_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(r.event_name, 'Diagnóstico Impera');
  assert.equal(buscarLead(id).next_meeting_at, iso(inicio));
  assert.equal(buscarLead(id).meetings_sem_horario, 0);
  assert.deepEqual(agendou.map((d) => d.inicio), [iso(inicio)]);
  assert.equal(listarReunioes()[0].lead_id, id);
  assert.match(textoDoFormulario(dadosDoFormulario(id, {})), /Reunião marcada: .*às \d{2}:\d{2}/);
  assert.deepEqual(api.pedidos.at(-1), { metodo: 'GET', url: `/calendar-bookings?ids=${codigoDe(body)}`, auth: 'Bearer token-da-api-de-teste' });
  const antes = reuniaoDe(id).updated_at;
  assert.equal((await conferirReservas()).horarios, 0);
  assert.equal(agendou.length, 1);
  assert.equal(reuniaoDe(id).updated_at, antes, 'sem mudança não grava');
  assert.equal(statusDasReunioes().futuras, 1);
});

test('duas pessoas ao mesmo tempo: cada uma com o seu horário, numa consulta só', async () => {
  comToken();
  const [b1, b2] = [resposta(), resposta()];
  const [l1, l2] = [await enviar(b1), await enviar(b2)];
  api.reservas = [reserva(codigoDe(b2), { inicio: Date.now() + 30 * HORA }), reserva(codigoDe(b1), { inicio: Date.now() + 60 * HORA })];
  api.pedidos = [];
  assert.equal((await conferirReservas()).horarios, 2);
  assert.equal(api.pedidos.length, 1);
  assert.ok(reuniaoDe(l1).start_time > reuniaoDe(l2).start_time);
});

test('remarcou e cancelou no Yay! Forms: o CRM acompanha', async () => {
  comToken();
  const body = resposta();
  const id = await enviar(body);
  api.reservas = [reserva(codigoDe(body))];
  await conferirReservas();
  const novo = Date.now() + 72 * HORA;
  api.reservas = [reserva(codigoDe(body), { inicio: novo, rescheduled: true })];
  assert.equal((await conferirReservas()).remarcadas, 1);
  assert.ok(Math.abs(Date.parse(buscarLead(id).next_meeting_at) - novo) < 1000);
  api.reservas = [reserva(codigoDe(body), { inicio: novo, status: 'cancelled', cancelReason: 'Imprevisto' })];
  assert.equal((await conferirReservas()).canceladas, 1);
  assert.equal(buscarLead(id).meetings_active, 0);
  assert.equal(buscarLead(id).meetings_canceled, 1);
  const eventos = db.all("SELECT type, data FROM lead_events WHERE lead_id = ? AND type LIKE 'meeting%' ORDER BY id", [id]);
  assert.deepEqual(eventos.map((e) => e.type), ['meeting_scheduled', 'meeting_time_set', 'meeting_rescheduled', 'meeting_canceled']);
  assert.equal(JSON.parse(eventos.at(-1).data).motivo, 'Imprevisto');
});

test('Yay! Forms recusou ou mudou a resposta: a reserva continua valendo e o motivo aparece na tela', async () => {
  console.error = () => {};
  comToken();
  const id = await enviar(resposta());
  for (const [status, corpo, esperado] of [[403, {}, /Gere um token novo/], [404, {}, /Gere um token novo/], [200, { data: { outro: 1 } }, /formato que o CRM não conhece/]]) {
    Object.assign(api, { status, corpo });
    await assert.rejects(conferirReservas(), esperado);
    assert.match(statusDasReunioes().erro, esperado);
  }
  assert.equal(buscarLead(id).meetings_sem_horario, 1);
  Object.assign(api, { status: 200, corpo: null });
  assert.equal((await conferirReservas()).nao_encontradas, 1);
  assert.equal(statusDasReunioes().erro, null);
  assert.equal(statusDasReunioes().sem_horario, 1);
});

test('horário não chegou em 5 minutos: a Alice e os celulares são avisados assim mesmo, uma vez', async () => {
  comToken();
  const id = await enviar(resposta());
  assert.equal(avisarAtrasadas(), 0);
  assert.equal(avisarAtrasadas(Date.now() + 6 * 60000), 1);
  assert.equal(avisarAtrasadas(Date.now() + 6 * 60000), 0);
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
  assert.equal(avisarAtrasadas(Date.now() + 6 * 60000), 0);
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
