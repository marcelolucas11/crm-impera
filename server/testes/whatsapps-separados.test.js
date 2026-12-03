// WhatsApps separados (dois números no mesmo grupo não se misturam) e "Apagar do CRM" (mensagem ou conversa),
// sem a importação do histórico trazer de volta.
import { prepararBanco, limparBanco, mensagem, socketFalso } from './ajuda.js';
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let db;
let lib;
let rec;
let conv;
let apagar;
let sock;

const GRUPO = '120363000000000777@g.us';
const RODRIGO = '5511900000002@s.whatsapp.net';
const CLIENTE = '5511955554444@s.whatsapp.net';

before(async () => {
  db = await prepararBanco();
  lib = await import('baileys');
  rec = await import('../src/modules/whatsapp/recebimento.js');
  conv = await import('../src/modules/whatsapp/conversas.js');
  apagar = await import('../src/modules/whatsapp/apagar.js');
  db.run("INSERT OR IGNORE INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'RODRIGO')");
});
beforeEach(async () => {
  await limparBanco();
  db.exec('DELETE FROM wa_apagadas; DELETE FROM wa_conversas_apagadas;');
  sock = socketFalso();
});

// Mensagem de grupo como cada número a recebe
function noGrupo({ id, deMim, participante = null, texto, minutosAtras = 0 }) {
  const m = mensagem({ jid: GRUPO, deMim, id, texto, participante: deMim ? null : participante, pushName: 'Marcelo Impera Services' });
  m.messageTimestamp = Math.floor((Date.now() - minutosAtras * 60000) / 1000);
  return m;
}

test('grupo com os dois números: cada um vê a sua conversa, sem a mensagem repetida', async () => {
  // O número 1 manda "Teste CRM" no grupo; o número 2 recebe a mesma mensagem (mesmo id) como de outra pessoa
  await rec.gravarLote(1, sock, lib, [noGrupo({ id: 'MSG1', deMim: true, texto: 'Teste CRM', minutosAtras: 2 })], 'ao_vivo');
  await rec.gravarLote(2, sock, lib, [noGrupo({ id: 'MSG1', deMim: false, participante: '5511900000001@s.whatsapp.net', texto: 'Teste CRM', minutosAtras: 2 })], 'ao_vivo');
  // Um cliente escreve: os dois números recebem e cada um guarda a sua cópia (antes só o primeiro guardava)
  await rec.gravarLote(1, sock, lib, [noGrupo({ id: 'MSG2', deMim: false, participante: CLIENTE, texto: 'bom dia', minutosAtras: 1 })], 'ao_vivo');
  await rec.gravarLote(2, sock, lib, [noGrupo({ id: 'MSG2', deMim: false, participante: CLIENTE, texto: 'bom dia', minutosAtras: 1 })], 'ao_vivo');

  const chave = `g:${GRUPO}`;
  const n1 = conv.mensagensDaConversa(chave, { numero: 1, marcarLidas: false }).mensagens;
  const n2 = conv.mensagensDaConversa(chave, { numero: 2, marcarLidas: false }).mensagens;
  assert.deepEqual(n1.map((m) => [m.body, m.from_me]), [['Teste CRM', true], ['bom dia', false]]);
  assert.deepEqual(n2.map((m) => [m.body, m.from_me]), [['Teste CRM', false], ['bom dia', false]]);
  // Cada número só na sua lista; sem número (ficha do lead) continua juntando
  assert.equal(conv.listarConversas({ numero: 1 }).conversas.length, 1);
  assert.equal(conv.listarConversas({ numero: 2 }).conversas.find((c) => c.chave === chave).nao_lidas, 2);
  assert.equal(conv.listarConversas({ numero: 1 }).conversas.find((c) => c.chave === chave).nao_lidas, 1);
  assert.deepEqual(conv.numerosDaConversa(chave).map((n) => n.id).sort(), [1, 2]);

  // Ler no número 1 não marca como lida no número 2
  conv.marcarConversaLida(chave, 1);
  assert.equal(conv.listarConversas({ numero: 2 }).conversas.find((c) => c.chave === chave).nao_lidas, 2);
  assert.deepEqual(conv.naoLidasPorNumero(), { 2: 1 });
});

test('mensagem enviada de um número para o outro aparece uma vez em cada número', async () => {
  await rec.gravarLote(1, sock, lib, [mensagem({ jid: RODRIGO, deMim: true, id: 'DIRETA', texto: 'oi Rodrigo' })], 'ao_vivo');
  await rec.gravarLote(2, sock, lib, [mensagem({ jid: '5511900000001@s.whatsapp.net', deMim: false, id: 'DIRETA', texto: 'oi Rodrigo' })], 'ao_vivo');
  const l1 = conv.listarConversas({ numero: 1 }).conversas;
  const l2 = conv.listarConversas({ numero: 2 }).conversas;
  assert.equal(l1.length, 1);
  assert.equal(l2.length, 1);
  assert.equal(conv.mensagensDaConversa(l1[0].chave, { numero: 1 }).mensagens.length, 1);
  assert.equal(conv.mensagensDaConversa(l2[0].chave, { numero: 2 }).mensagens.length, 1);
});

test('apagar mensagem do CRM: some, apaga só daquele número e não volta pelo histórico', async () => {
  for (const n of [1, 2]) {
    await rec.gravarLote(n, sock, lib, [
      noGrupo({ id: 'A', deMim: false, participante: CLIENTE, texto: 'primeira', minutosAtras: 3 }),
      noGrupo({ id: 'B', deMim: false, participante: CLIENTE, texto: 'segunda', minutosAtras: 2 }),
    ], 'historico');
  }
  const chave = `g:${GRUPO}`;
  const alvo = conv.mensagensDaConversa(chave, { numero: 1 }).mensagens.find((m) => m.body === 'primeira');
  assert.equal(apagar.apagarMensagensDoCrm([alvo.id]), 1);
  assert.deepEqual(conv.mensagensDaConversa(chave, { numero: 1 }).mensagens.map((m) => m.body), ['segunda']);
  assert.deepEqual(conv.mensagensDaConversa(chave, { numero: 2 }).mensagens.map((m) => m.body), ['primeira', 'segunda']);
  // Histórico de novo: não volta
  await rec.gravarLote(1, sock, lib, [noGrupo({ id: 'A', deMim: false, participante: CLIENTE, texto: 'primeira', minutosAtras: 3 })], 'historico');
  assert.deepEqual(conv.mensagensDaConversa(chave, { numero: 1 }).mensagens.map((m) => m.body), ['segunda']);
});

test('apagar conversa do CRM: some do número escolhido; histórico antigo não volta, mensagem nova aparece', async () => {
  for (const n of [1, 2]) {
    await rec.gravarLote(n, sock, lib, [
      noGrupo({ id: 'C1', deMim: false, participante: CLIENTE, texto: 'antiga 1', minutosAtras: 30 }),
      noGrupo({ id: 'C2', deMim: false, participante: CLIENTE, texto: 'antiga 2', minutosAtras: 20 }),
    ], 'historico');
  }
  const chave = `g:${GRUPO}`;
  assert.equal(apagar.apagarConversaDoCrm(chave, 1), 2);
  assert.equal(conv.listarConversas({ numero: 1 }).conversas.length, 0);
  assert.equal(conv.listarConversas({ numero: 2 }).conversas.length, 1);
  // Importação do histórico de novo: as antigas não voltam
  await rec.gravarLote(1, sock, lib, [noGrupo({ id: 'C1', deMim: false, participante: CLIENTE, texto: 'antiga 1', minutosAtras: 30 })], 'historico');
  assert.equal(conv.listarConversas({ numero: 1 }).conversas.length, 0);
  // Mensagem nova: a conversa volta só com ela
  await rec.gravarLote(1, sock, lib, [noGrupo({ id: 'C3', deMim: false, participante: CLIENTE, texto: 'nova', minutosAtras: 0 })], 'ao_vivo');
  assert.deepEqual(conv.mensagensDaConversa(chave, { numero: 1 }).mensagens.map((m) => m.body), ['nova']);
});
