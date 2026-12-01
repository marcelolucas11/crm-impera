// "Aguardando o lead responder" (kanban e WhatsApp) e marcadores em massa nos cartões selecionados (0.38.0).
import { prepararBanco, limparBanco } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';

await prepararBanco();
const { run, get, exec } = await import('../src/db.js');
const leads = await import('../src/modules/leads/service.js');
const conversas = await import('../src/modules/whatsapp/conversas.js');
const fu = await import('../src/modules/ia/followup.js');

const etapa = (papel) => get('SELECT id FROM stages WHERE role = ?', [papel]).id;
const etapaFinal = () => get("SELECT id FROM stages WHERE kind <> 'open' LIMIT 1").id;
const etapaDoLead = (id) => get('SELECT s.name FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ?', [id]).name;
const minutos = (m) => new Date(Date.now() - m * 60000).toISOString();

let tel = 0;
function novoLead(nome, { stage = etapa('entrada'), phone } = {}) {
  tel++;
  const fone = phone === undefined ? `55119888${String(tel).padStart(5, '0')}` : phone;
  return Number(run('INSERT INTO leads (name, phone, stage_id) VALUES (?, ?, ?)', [nome, fone, stage]).lastInsertRowid);
}
let wa = 0;
function msg(leadId, deMim, minutosAtras, type = 'texto') {
  wa++;
  const jid = `${get('SELECT phone FROM leads WHERE id = ?', [leadId]).phone}@s.whatsapp.net`;
  run('INSERT INTO wa_messages (lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [leadId, jid, `W${wa}`, deMim ? 1 : 0, type, 'oi', minutos(minutosAtras)]);
}

async function preparar() {
  await limparBanco();
  exec('DELETE FROM ia_followups;');
}

test('aguardando o lead: nossa última mensagem sem resposta; ligação não conta; etapa final não entra', async () => {
  await preparar();
  const esperando = novoLead('Ana');
  msg(esperando, false, 30); msg(esperando, true, 20);
  const respondeu = novoLead('Bruno');
  msg(respondeu, true, 30); msg(respondeu, false, 10);
  const soLigacao = novoLead('Caio');
  msg(soLigacao, true, 30); msg(soLigacao, false, 20); msg(soLigacao, true, 5, 'chamada');
  const semConversa = novoLead('Davi');
  const fechado = novoLead('Eva', { stage: etapaFinal() });
  msg(fechado, true, 5);

  assert.ok(leads.buscarLead(esperando).aguardando_lead_desde);
  assert.equal(leads.buscarLead(respondeu).aguardando_lead_desde, null);
  assert.equal(leads.buscarLead(soLigacao).aguardando_lead_desde, null);
  assert.equal(leads.buscarLead(semConversa).aguardando_lead_desde, null);
  assert.equal(leads.buscarLead(fechado).aguardando_lead_desde, null);

  // Na tela de WhatsApp: filtro "Aguardando o lead"
  const nomes = conversas.listarConversas({ filtro: 'aguardando_lead' }).conversas.map((c) => c.nome).sort();
  assert.deepEqual(nomes, ['Ana', 'Eva']);
});

test('marcadores em massa: liga e tira "aguardando" e "aguardando fechar" sem duplicar histórico', async () => {
  await preparar();
  const a = novoLead('A'); const b = novoLead('B');
  leads.alternarMarcador('aguardando', a, true, { nota: 'nota antiga' });

  let r = await leads.marcarLeadsEmMassa([a, b], 'aguardando', true, null);
  assert.equal(r.alterados, 1); // A já estava marcado
  assert.equal(get('SELECT waiting_note FROM leads WHERE id = ?', [a]).waiting_note, 'nota antiga');
  assert.ok(get('SELECT waiting_since FROM leads WHERE id = ?', [b]).waiting_since);
  assert.equal(get("SELECT count(*) AS n FROM lead_events WHERE lead_id = ? AND type = 'waiting_on'", [a]).n, 1);

  r = await leads.marcarLeadsEmMassa([a, b], 'aguardando', false, null);
  assert.equal(r.alterados, 2);
  assert.equal(get('SELECT count(*) AS n FROM leads WHERE waiting_since IS NOT NULL').n, 0);

  r = await leads.marcarLeadsEmMassa([a, b], 'fechando', true, null);
  assert.equal(r.alterados, 2);
  assert.equal(get('SELECT count(*) AS n FROM leads WHERE closing_since IS NOT NULL').n, 2);
});

test('marcadores em massa: não compareceu leva para No-show e desfazer devolve à etapa', async () => {
  await preparar();
  const reuniao = etapa('reuniao');
  const a = novoLead('A', { stage: reuniao }); const b = novoLead('B', { stage: reuniao });
  const r = await leads.marcarLeadsEmMassa([a, b], 'noshow', true, null);
  assert.equal(r.alterados, 2);
  assert.equal(etapaDoLead(a), 'No-show');
  await leads.marcarLeadsEmMassa([a], 'noshow', false, null);
  assert.equal(get('SELECT stage_id FROM leads WHERE id = ?', [a]).stage_id, reuniao);
  assert.equal(etapaDoLead(b), 'No-show');
});

test('marcadores em massa: follow-up pula quem não pode e não recomeça quem já está', async () => {
  await preparar();
  const a = novoLead('A'); const semFone = novoLead('Sem', { phone: null }); const c = novoLead('C');
  fu.colocarNoFollowup(c);
  run('UPDATE ia_followups SET etapa = 3 WHERE lead_id = ?', [c]);

  let r = await leads.marcarLeadsEmMassa([a, semFone, c], 'followup', true, null);
  assert.equal(r.alterados, 1);
  assert.equal(r.pulados.length, 1);
  assert.equal(r.pulados[0].id, semFone);
  assert.match(r.pulados[0].motivo, /telefone/);
  assert.equal(get("SELECT etapa FROM ia_followups WHERE lead_id = ? AND status = 'ativo'", [c]).etapa, 3);

  r = await leads.marcarLeadsEmMassa([a, semFone, c], 'followup', false, null);
  assert.equal(r.alterados, 2);
  assert.equal(get("SELECT count(*) AS n FROM ia_followups WHERE status = 'ativo'").n, 0);
});

test('marcadores em massa: marcador inválido ou lista vazia dá erro', async () => {
  await assert.rejects(leads.marcarLeadsEmMassa([1], 'qualquer', true), /inválido/);
  await assert.rejects(leads.marcarLeadsEmMassa([], 'aguardando', true), /Selecione/);
});
