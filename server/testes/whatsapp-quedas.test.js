// 0.46.0: quedas a cada 50 minutos (recibo do status dos contatos), registro das quedas e importação que segue adiante.
process.env.WHATSAPP_HISTORICO_INTERVALO_MS = '1';
process.env.WHATSAPP_HISTORICO_ESPERA_MS = '30';
process.env.WHATSAPP_HISTORICO_PAUSAS_MS = '10';

import { prepararBanco, limparBanco, mensagem } from './ajuda.js';
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

let db; let lib; let ger; let hist; let sock; let logs; let quedas;
const esperar = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const tipos = () => lib.proto.HistorySync.HistorySyncType;

function criarSocketFalso() {
  const enviados = [];
  return {
    ev: new EventEmitter(), ws: new EventEmitter(), enviados,
    sendNode: async (n) => { enviados.push(n); },
    user: { id: '5511900000000:3@s.whatsapp.net', lid: '99999999999999@lid' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    fetchMessageHistory: async () => 'pedido',
    groupMetadata: async () => ({ subject: 'Grupo' }),
    end: () => {},
  };
}

async function conectar() {
  const e = (await import('../src/modules/whatsapp/instancias.js')).estado(1);
  clearTimeout(e.timer);
  e.sock = null;
  e.status = 'desconectado';
  await ger.conectar(1);
  sock.ev.emit('connection.update', { connection: 'open' });
  return e;
}

before(async () => {
  db = await prepararBanco();
  lib = await import('baileys');
  ger = await import('../src/modules/whatsapp/gerenciador.js');
  hist = await import('../src/modules/whatsapp/historico.js');
  logs = await import('../src/logs.js');
  quedas = await import('../src/modules/whatsapp/quedas.js');
  db.run("INSERT OR IGNORE INTO wa_instances (id, name) VALUES (1, 'Comercial')");
  ger.definirFabricaSocket(async () => { sock = criarSocketFalso(); return { sock, saveCreds: () => {} }; });
});
beforeEach(async () => {
  await limparBanco();
  db.run("DELETE FROM integration_state WHERE name LIKE 'whatsapp_%'");
  db.run('UPDATE wa_instances SET historico_auto = 1');
  (await import('../src/modules/whatsapp/instancias.js')).estado(1).historico = null;
  await conectar();
});

test('o CRM confirma o status de um contato, sem código de erro', async () => {
  sock.ws.emit('CB:status', { tag: 'status', attrs: { id: 'ABC', from: 'status@broadcast', participant: '123@lid', type: 'media', t: '1', offline: '0' } });
  await esperar(5);
  assert.deepEqual(sock.enviados, [{ tag: 'ack', attrs: { id: 'ABC', to: 'status@broadcast', class: 'status', participant: '123@lid', type: 'media' } }]);
  // Pacote sem identificação não derruba nada
  sock.ws.emit('CB:status', { tag: 'status', attrs: {} });
  await esperar(5);
  assert.equal(sock.enviados.length, 1);
});

test('se o Baileys já cuidar do pacote <status>, o CRM não confirma em dobro', async () => {
  const { confirmarStatusDosContatos } = await import('../src/modules/whatsapp/statusDosContatos.js');
  const s = criarSocketFalso();
  s.ws.on('CB:status', () => {});
  assert.equal(confirmarStatusDosContatos(s), false);
  assert.equal(confirmarStatusDosContatos({ ev: new EventEmitter() }), false);
});

test('a versão atual do Baileys ainda não trata o <status> (quando tratar, o recibo do CRM sai de cena sozinho)', async () => {
  const fs = await import('node:fs');
  const arquivo = fs.readFileSync(new URL('../node_modules/baileys/lib/Socket/messages-recv.js', import.meta.url), 'utf8');
  assert.ok(!/CB:status/.test(arquivo), 'o Baileys agora trata CB:status: dá para apagar statusDosContatos.js');
});

test('queda: o log diz quanto tempo ficou conectado, o que estava pedindo e o motivo, sem telefone; e não é "sessão corrompida"', async () => {
  const e = await conectar();
  e.conectadoEm = Date.now() - 50 * 60000;
  quedas.anotarPedido(e, 'historico');
  const erro = Object.assign(new Error('Stream Errored (ack)'), {
    output: { statusCode: 500 }, data: { tag: 'ack', attrs: { class: 'status', type: 'media', from: 'status@broadcast', participant: '5511912345678@s.whatsapp.net', id: 'XYZ' } },
  });
  sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: erro } });
  clearTimeout(e.timer);
  logs.ativarLogs();
  logs.gravarPendentes();
  const l = db.get("SELECT * FROM logs_sistema WHERE codigo = 'WA_ENCERROU_CONEXAO' ORDER BY id DESC LIMIT 1");
  assert.ok(l, 'gravou com o nome certo');
  assert.equal(l.nivel, 'aviso');
  const c = JSON.parse(l.contexto);
  assert.equal(c.minutos_conectado, 50);
  assert.equal(c.ultimo_pedido, 'historico');
  assert.equal(c.importando_historico, false);
  assert.equal(c.motivo_do_whatsapp, 'ack class=status type=media');
  assert.ok(!l.contexto.includes('5511912345678'));
  assert.equal(e.status, 'reconectando');
  assert.deepEqual(quedas.resumoDasQuedas(1), { hoje: 1, ontem: null });
  // Dois dias depois: hoje 0, e a comparação aparece
  assert.deepEqual(quedas.resumoDasQuedas(1, Date.now() + 30 * 3600000), { hoje: 0, ontem: 1 });
});

test('conversa em que o celular não responde é pulada por 24 h: depois da queda, a importação segue da próxima', async () => {
  const [a, b] = ['5511900000071@s.whatsapp.net', '5511900000072@s.whatsapp.net'];
  sock.ev.emit('messaging-history.set', { messages: [mensagem({ jid: a, diasAtras: 5 }), mensagem({ jid: b, diasAtras: 10 })], syncType: tipos().RECENT });
  await esperar(80);
  const pedidos = [];
  sock.fetchMessageHistory = async (_n, chave) => { pedidos.push(chave.remoteJid); };
  const rodando = hist.importarHistorico(1, { automatico: true });
  await esperar(20);
  assert.equal(pedidos[0], a); // a mais recente primeiro
  await esperar(40);
  sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: Object.assign(new Error('Connection was lost'), { output: { statusCode: 408 } }) } });
  const p = await rodando;
  assert.equal(p.fase, 'interrompido');
  assert.ok(db.get('SELECT history_try_at FROM wa_chats WHERE jid = ?', [a]).history_try_at);

  await conectar();
  const depois = [];
  sock.fetchMessageHistory = async (_n, chave) => {
    depois.push(chave.remoteJid);
    setTimeout(() => sock.ev.emit('messaging-history.set', { messages: [], syncType: tipos().ON_DEMAND, chats: [] }), 2);
  };
  const fim = await hist.importarHistorico(1, { automatico: true });
  assert.ok(!depois.includes(a), 'não volta para a conversa que não respondeu');
  assert.equal(depois[0], b);
  assert.equal(fim.fase, 'concluido');

  // 24 h depois (ou no clique do botão), ela entra de novo
  const doBotao = [];
  sock.fetchMessageHistory = async (_n, chave) => { doBotao.push(chave.remoteJid); setTimeout(() => sock.ev.emit('messaging-history.set', { messages: [], syncType: tipos().ON_DEMAND }), 2); };
  await hist.importarHistorico(1);
  assert.ok(doBotao.includes(a));
});

test('interruptor por número: desligado, a importação não começa sozinha e a que está rodando para', async () => {
  const jid = '5511900000073@s.whatsapp.net';
  sock.ev.emit('messaging-history.set', { messages: [mensagem({ jid, diasAtras: 5 })], syncType: tipos().RECENT });
  await esperar(80);
  sock.fetchMessageHistory = async () => {};
  const rodando = hist.importarHistorico(1, { automatico: true });
  await esperar(10);
  hist.definirImportacaoAutomatica(1, false);
  const p = await rodando;
  assert.equal(p.fase, 'interrompido');
  assert.match(p.erro, /desligada neste número/);
  const e = await conectar();
  assert.equal(e.complementarAoTerminar, false);
  assert.equal(ger.listarNumeros()[0].historico_auto, false);
  hist.definirImportacaoAutomatica(1, true);
  assert.equal(e.complementarAoTerminar, true);
});
