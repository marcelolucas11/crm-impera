// Visto só ao responder (0.42.0): abrir a conversa (aba WhatsApp, kanban de leads ou de grupos), ouvir áudio e abrir
// documento não marcam como lida nem mandam o ✓✓ azul. Quando a equipe envia mensagem por um WhatsApp, as recebidas
// daquele número na conversa viram lidas. Socket falso: nada sai para o WhatsApp de verdade.
import { prepararBanco, limparBanco, segundos } from './ajuda.js';
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import express from 'express';

let db;
let ger;
let conv;
let whatsapp;
const socks = {};
const lidasNoWhatsApp = [];

const GRUPO = '120363000000000999@g.us';
const CLIENTE = '5511955554444@s.whatsapp.net';

function criarSocketFalso(id) {
  return {
    ev: new EventEmitter(),
    user: { id: `551190000000${id}:3@s.whatsapp.net`, lid: `9999999999999${id}@lid` },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    sendMessage: async (jid, conteudo, opcoes) => ({ key: { remoteJid: jid, fromMe: true, id: opcoes?.messageId }, message: { conversation: conteudo.text || '' }, messageTimestamp: segundos(0) }),
    readMessages: async (chaves) => { lidasNoWhatsApp.push({ numero: id, chaves }); },
    onWhatsApp: async (...nums) => nums.map((n) => ({ jid: `${n}@s.whatsapp.net`, exists: true })),
    presenceSubscribe: async () => {},
    sendPresenceUpdate: async () => {},
    groupMetadata: async () => ({ subject: 'Grupo' }),
    logout: async () => {},
    end: () => {},
  };
}

let servidor;
let base;
before(async () => {
  db = await prepararBanco();
  ger = await import('../src/modules/whatsapp/gerenciador.js');
  conv = await import('../src/modules/whatsapp/conversas.js');
  whatsapp = await import('../src/modules/whatsapp/index.js');
  db.run("INSERT OR IGNORE INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'RODRIGO')");
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Marcelo', 'm@t.com', 'x', 'admin')");
  ger.definirFabricaSocket(async (id) => {
    socks[id] = criarSocketFalso(id);
    return { sock: socks[id], saveCreds: () => {} };
  });
  for (const id of [1, 2]) {
    await ger.conectar(id);
    socks[id].ev.emit('connection.update', { connection: 'open' });
  }

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: 1 }; next(); });
  whatsapp.default.register(app);
  servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});
after(() => { servidor?.close(); ger.pararTodos?.(); });

beforeEach(async () => {
  await limparBanco();
  lidasNoWhatsApp.length = 0;
  // Cliente escreveu no grupo: cada WhatsApp guarda a sua cópia, nenhuma lida
  const quando = new Date(Date.now() - 60000).toISOString();
  db.run("INSERT INTO wa_chats (jid, name, is_group) VALUES (?, 'Cliente Jaqueira', 1)", [GRUPO]);
  db.run(`INSERT INTO wa_messages (instance_id, chat_jid, wa_id, from_me, type, body, timestamp, participant_jid) VALUES
          (1, ?, 'G1', 0, 'texto', 'bom dia, e os anúncios?', ?, ?), (2, ?, 'G1', 0, 'texto', 'bom dia, e os anúncios?', ?, ?),
          (1, ?, 'D1', 0, 'audio', NULL, ?, NULL)`,
  [GRUPO, quando, CLIENTE, GRUPO, quando, CLIENTE, CLIENTE, quando]);
});

const naoLidas = (numero, chat = GRUPO) => db.get('SELECT count(*) n FROM wa_messages WHERE chat_jid = ? AND instance_id = ? AND from_me = 0 AND read_at IS NULL', [chat, numero]).n;
const esperar = (ms = 60) => new Promise((r) => setTimeout(r, ms));
async function pedir(caminho, metodo = 'GET', corpo) {
  const r = await fetch(`${base}${caminho}`, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  let dados = null;
  try { dados = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, dados };
}

test('abrir a conversa (com ou sem WhatsApp escolhido) não marca como lida nem manda o visto', async () => {
  const chave = encodeURIComponent(`g:${GRUPO}`);
  assert.equal((await pedir(`/whatsapp/conversas/${chave}/mensagens?numero=1`)).status, 200);
  assert.equal((await pedir(`/whatsapp/conversas/${chave}/mensagens`)).status, 200); // ficha (junta os números)
  assert.equal((await pedir(`/whatsapp/conversas/${encodeURIComponent(`t:${CLIENTE.split('@')[0]}`)}/mensagens?numero=1`)).status, 200);
  await esperar();
  assert.equal(naoLidas(1), 1);
  assert.equal(naoLidas(2), 1);
  assert.equal(naoLidas(1, CLIENTE), 1);
  assert.equal(conv.listarConversas({ numero: 1 }).conversas.find((c) => c.chave === `g:${GRUPO}`).nao_lidas, 1);
  assert.deepEqual(lidasNoWhatsApp, []);
  // A função também não marca por padrão
  conv.mensagensDaConversa(`g:${GRUPO}`, { numero: 1 });
  assert.equal(naoLidas(1), 1);
});

test('enviar mensagem marca como lida só no WhatsApp que enviou (e manda o ✓✓ azul por ele)', async () => {
  const chave = encodeURIComponent(`g:${GRUPO}`);
  const r = await pedir(`/whatsapp/conversas/${chave}/mensagens`, 'POST', { texto: 'Bom dia! Já vou ver.', numero_id: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  await esperar();
  assert.equal(naoLidas(1), 0);
  assert.equal(naoLidas(2), 1); // o outro número continua com o "não lida"
  assert.equal(naoLidas(1, CLIENTE), 1); // outra conversa não muda
  assert.equal(lidasNoWhatsApp.length, 1);
  assert.equal(lidasNoWhatsApp[0].numero, 1);
  assert.deepEqual(lidasNoWhatsApp[0].chaves.map((c) => [c.remoteJid, c.id, c.participant]), [[GRUPO, 'G1', CLIENTE]]);
});

test('envio que falha não marca; "Marcar como lida" do menu continua marcando', async () => {
  const chave = encodeURIComponent(`g:${GRUPO}`);
  // Mensagem vazia (recusada) e número que não existe
  assert.equal((await pedir(`/whatsapp/conversas/${chave}/mensagens`, 'POST', { texto: '   ', numero_id: 1 })).status, 400);
  assert.notEqual((await pedir(`/whatsapp/conversas/${chave}/mensagens`, 'POST', { texto: 'oi', numero_id: 99 })).status, 201);
  await esperar();
  assert.equal(naoLidas(1), 1);
  assert.deepEqual(lidasNoWhatsApp, []);

  // Ação manual do menu da conversa
  assert.equal((await pedir(`/whatsapp/conversas/${chave}/lida?numero=2`, 'POST')).status, 200);
  assert.equal(naoLidas(2), 0);
  assert.equal(naoLidas(1), 1);
});

test('envio automático (disparo, IA, lembrete) não marca como lida', async () => {
  const envio = await import('../src/modules/whatsapp/envio.js');
  // Ambientes: automação da IA só sai por número com "Alice atende neste número" ligado
  db.run('UPDATE wa_instances SET ia_atende = 1 WHERE id = 1');
  await envio.enviar(1, { jid: GRUPO }, { texto: 'Lembrete automático', automatico: true, origem: 'lembrete', semPrevia: true }, null);
  await esperar();
  assert.equal(naoLidas(1), 1);
  assert.deepEqual(lidasNoWhatsApp, []);
});

test('lead: responder pelo kanban marca só as mensagens que chegaram naquele WhatsApp', async () => {
  const { criarLeadDireto } = await import('./ajuda.js');
  const lead = await criarLeadDireto({ nome: 'Lead Teste', telefone: '5511955554444' });
  db.run('UPDATE wa_messages SET lead_id = ? WHERE chat_jid = ?', [lead, CLIENTE]);
  db.run(`INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES
          (2, ?, ?, 'D2', 0, 'texto', 'mandei no outro número também', ?)`, [lead, CLIENTE, new Date().toISOString()]);
  const abrir = await pedir(`/whatsapp/conversas/${encodeURIComponent(`l:${lead}`)}/mensagens`);
  assert.equal(abrir.status, 200);
  assert.equal(naoLidas(1, CLIENTE) + naoLidas(2, CLIENTE), 2);
  const r = await pedir(`/leads/${lead}/mensagens`, 'POST', { texto: 'Oi! Tudo bem?', numero_id: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  await esperar();
  assert.equal(naoLidas(1, CLIENTE), 0);
  assert.equal(naoLidas(2, CLIENTE), 1);
  assert.deepEqual(lidasNoWhatsApp.map((x) => [x.numero, x.chaves.map((c) => c.id)]), [[1, ['D1']]]);
});
