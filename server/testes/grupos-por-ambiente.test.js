// Cada ambiente vê só os grupos e contatos dos números dele (migração 036): kanban de grupos, comentários, Selene e disparos.
// A lista vem do próprio WhatsApp do número; grupo com os dois números aparece para os dois, cada um com as suas não lidas.
import { prepararBanco } from './ajuda.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const SO_MARCELO = '120363000000000001@g.us';
const DOS_DOIS = '120363000000000002@g.us';
const SO_RODRIGO = '120363000000000003@g.us';
const RODRIGO_SEM_CONVERSA = '120363000000000004@g.us';
const DOS_DOIS_SEM_CONVERSA = '120363000000000005@g.us';
const MARCELO_SAIU = '120363000000000006@g.us';
const ANTIGO_SEM_DONO = '120363000000000007@g.us';

let db;
let amb;
let grupos;
let doNumero;
let M;
let R;
let servidor;
let base;
let usuarioAtual = 1;
let seq = 0;

function mensagem(numero, jid, texto, minutos, { minha = false, participante = '5511911112222@s.whatsapp.net', id = null } = {}) {
  db.run(`INSERT INTO wa_messages (instance_id, chat_jid, wa_id, from_me, type, body, timestamp, participant_jid, participant_name)
          VALUES (?, ?, ?, ?, 'texto', ?, ?, ?, 'Cliente')`,
  [numero, jid, id || `M${++seq}`, minha ? 1 : 0, texto, new Date(Date.now() - minutos * 60000).toISOString(), minha ? null : participante]);
}
const kanban = (ambiente, usuario) => amb.noAmbiente(ambiente, () => grupos.montarKanban(usuario));
const jids = (ambiente, usuario) => kanban(ambiente, usuario).cards.map((c) => c.jid).sort();
const socket = (...lista) => ({ groupFetchAllParticipating: async () => Object.fromEntries(lista.map((id) => [id, { id }])) });

before(async () => {
  db = await prepararBanco();
  db.run(`INSERT INTO users (id, name, email, password_hash, role, cargo, permissoes) VALUES
    (1, 'Marcelo', 'm@t.com', 'x', 'admin', 'adm', '{}'), (2, 'Rodrigo', 'r@t.com', 'x', 'admin', 'adm', '{}')`);
  db.run("INSERT INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'RODRIGO')");
  amb = await import('../src/ambiente.js');
  (await import('../src/modules/ambientes/preparar.js')).prepararAmbientes();
  amb.recarregarAmbientes();
  M = amb.ambienteDoUsuario(1);
  R = amb.ambienteDoUsuario(2);
  db.run('UPDATE wa_instances SET ambiente_id = ? WHERE id = 2', [R]);
  amb.recarregarAmbientes();
  grupos = await import('../src/modules/grupos/index.js');
  doNumero = await import('../src/modules/whatsapp/gruposDoNumero.js');

  // Como o banco estava antes: uma linha por grupo no CRM inteiro, com o primeiro número que o trouxe
  for (const [jid, nome, numero] of [
    [SO_MARCELO, 'Cliente do Marcelo', 1], [DOS_DOIS, 'QG Impera', 1], [SO_RODRIGO, 'Afazeres do Rodrigo', 2],
    [RODRIGO_SEM_CONVERSA, 'Futebol do Rodrigo', 2], [DOS_DOIS_SEM_CONVERSA, 'Avisos', 1], [MARCELO_SAIU, 'Grupo antigo', 1], [ANTIGO_SEM_DONO, 'Sem dono', null],
  ]) db.run('INSERT INTO wa_chats (jid, name, is_group, instance_id) VALUES (?, ?, 1, ?)', [jid, nome, numero]);
  mensagem(1, SO_MARCELO, 'bom dia', 30);
  mensagem(1, DOS_DOIS, 'kkkkk', 5, { id: 'QG1' });
  mensagem(2, DOS_DOIS, 'kkkkk', 5, { id: 'QG1', minha: true });
  mensagem(2, SO_RODRIGO, 'comprar cabo', 1);

  // O que a migração 036 faz com um banco que já tem dados
  const sql = fs.readFileSync(path.resolve(import.meta.dirname, '../migrations/036_grupos_por_numero.sql'), 'utf8');
  for (const comando of sql.split(/;\s*\n/).filter((c) => /INSERT OR IGNORE/.test(c))) db.exec(comando);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: usuarioAtual }; next(); });
  grupos.default.register(app);
  servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/grupos`;
});
after(() => servidor?.close());

async function pedir(caminho, { metodo = 'GET', corpo, usuario = 1, ambiente = null } = {}) {
  usuarioAtual = usuario;
  const r = await fetch(`${base}${caminho}`, {
    method: metodo, headers: { ...(corpo ? { 'Content-Type': 'application/json' } : {}), ...(ambiente ? { 'X-Ambiente': String(ambiente) } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
}

test('logo depois da atualização: cada um já deixa de ver os grupos do outro', () => {
  assert.deepEqual(jids(M, 1), [SO_MARCELO, DOS_DOIS, DOS_DOIS_SEM_CONVERSA, MARCELO_SAIU]);
  assert.deepEqual(jids(R, 2), [DOS_DOIS, SO_RODRIGO, RODRIGO_SEM_CONVERSA]);
  // Rotina interna, sem ambiente: vê tudo
  assert.equal(grupos.montarKanban(1).cards.length, 7);
});

test('quando o número conecta, vale a lista do próprio celular; grupo com conversa guardada nunca sai', async () => {
  // Marcelo saiu de "Grupo antigo" (sem conversa) e de "Cliente do Marcelo" (com conversa); entrou no "Sem dono"
  assert.equal(await doNumero.sincronizarGrupos(1, socket(DOS_DOIS, DOS_DOIS_SEM_CONVERSA, ANTIGO_SEM_DONO)), true);
  assert.equal(await doNumero.sincronizarGrupos(2, socket(DOS_DOIS, SO_RODRIGO, RODRIGO_SEM_CONVERSA, DOS_DOIS_SEM_CONVERSA)), true);
  assert.deepEqual(jids(M, 1), [SO_MARCELO, DOS_DOIS, DOS_DOIS_SEM_CONVERSA, ANTIGO_SEM_DONO]);
  assert.deepEqual(jids(R, 2), [DOS_DOIS, SO_RODRIGO, RODRIGO_SEM_CONVERSA, DOS_DOIS_SEM_CONVERSA]);
  // Nada é apagado
  assert.equal(db.get('SELECT count(*) AS n FROM wa_chats WHERE is_group = 1').n, 7);
  assert.equal(db.get('SELECT count(*) AS n FROM wa_messages').n, 4);

  // O número cai e volta: não pergunta de novo antes de 6 horas
  const naoPergunte = { groupFetchAllParticipating: () => assert.fail('perguntou de novo') };
  assert.equal(await doNumero.sincronizarGrupos(1, naoPergunte), false);
  // Resposta vazia ou erro do WhatsApp não some com nada
  db.run('UPDATE wa_instances SET grupos_em = NULL WHERE id = 1');
  assert.equal(await doNumero.sincronizarGrupos(1, socket()), false);
  await assert.rejects(doNumero.sincronizarGrupos(1, { groupFetchAllParticipating: async () => { throw new Error('caiu'); } }));
  assert.equal(jids(M, 1).length, 4);
});

test('grupo com os dois números: prévia, não lidas e números só do ambiente', () => {
  const doMarcelo = kanban(M, 1).cards.find((c) => c.jid === DOS_DOIS);
  assert.deepEqual(Object.keys(doMarcelo.numeros), ['1']);
  assert.equal(doMarcelo.nao_lidas, 1);
  assert.equal(doMarcelo.ultima.minha, false); // quem mandou foi o Rodrigo
  const doRodrigo = kanban(R, 2).cards.find((c) => c.jid === DOS_DOIS);
  assert.deepEqual(Object.keys(doRodrigo.numeros), ['2']);
  assert.equal(doRodrigo.nao_lidas, 0);
  assert.equal(doRodrigo.ultima.minha, true);
});

test('grupo novo entra sozinho no ambiente do número que recebeu a mensagem', async () => {
  const novo = '120363000000000099@g.us';
  const rec = await import('../src/modules/whatsapp/recebimento.js');
  const lib = await import('baileys');
  const { mensagem: msgWa, socketFalso } = await import('./ajuda.js');
  await amb.noAmbiente(R, () => rec.gravarLote(2, socketFalso(), lib, [msgWa({ jid: novo, texto: 'oi', participante: '5511911112222@s.whatsapp.net' })], 'ao_vivo'));
  assert.ok(jids(R, 2).includes(novo));
  assert.ok(!jids(M, 1).includes(novo));
});

test('rotas: grupo, comentário e arquivo de um número de outro ambiente não existem (404)', async () => {
  const c = await pedir(`/cards/${SO_RODRIGO}/comentarios`, { metodo: 'POST', usuario: 2, corpo: { texto: 'só meu' } });
  assert.equal(c.status, 201);
  db.run("INSERT INTO wa_grupo_anexos (id, comentario_id, user_id, nome, mime, caminho, tamanho) VALUES (50, ?, 2, 'a.txt', 'text/plain', 'grupos/a.txt', 1)", [c.dados.id]);
  for (const [caminho, metodo, corpo] of [
    [`/cards/${SO_RODRIGO}/comentarios`, 'GET'], [`/cards/${SO_RODRIGO}/comentarios`, 'POST', { texto: 'x' }],
    [`/cards/${SO_RODRIGO}/mover`, 'PUT', { coluna_id: null }], [`/cards/${SO_RODRIGO}/tags`, 'PUT', { ids: [] }],
    [`/cards/${SO_RODRIGO}`, 'PATCH', { oculto: true }], [`/comentarios/${c.dados.id}`, 'PATCH', { texto: 'y' }],
    [`/comentarios/${c.dados.id}`, 'DELETE'], ['/anexos/50', 'GET'], ['/anexos/50', 'DELETE'],
  ]) assert.equal((await pedir(caminho, { metodo, corpo })).status, 404, `${metodo} ${caminho}`);
  // No grupo que os dois têm, o comentário da equipe continua aparecendo para os dois
  await pedir(`/cards/${DOS_DOIS}/comentarios`, { metodo: 'POST', usuario: 2, corpo: { texto: 'reunião sexta' } });
  assert.equal((await pedir(`/cards/${DOS_DOIS}/comentarios`)).dados.comentarios[0].texto, 'reunião sexta');
  // ADM que troca para o ambiente do Rodrigo vê os grupos de lá
  assert.ok((await pedir('/', { ambiente: R })).dados.cards.some((x) => x.jid === SO_RODRIGO));
  assert.ok(!(await pedir('/')).dados.cards.some((x) => x.jid === SO_RODRIGO));
});

test('Selene e disparos: grupos e contatos só do ambiente', async () => {
  const dados = await import('../src/modules/agente/dados.js');
  const { identificarTelefone } = await import('../src/modules/disparos/contatos.js');
  const { consultar } = await import('../src/modules/agente/consulta.js');
  db.run("INSERT INTO wa_contacts (jid, phone, name) VALUES ('5511955550001@s.whatsapp.net', '5511955550001', 'Beltrano do Rodrigo')");
  mensagem(2, '5511955550001@s.whatsapp.net', 'oi', 3);
  const nomes = (a, termo) => amb.noAmbiente(a, () => dados.acharConversas(termo)).map((x) => x.nome);
  assert.deepEqual(nomes(M, 'rodrigo'), []);
  assert.deepEqual(nomes(R, 'rodrigo').sort(), ['Afazeres do Rodrigo', 'Beltrano do Rodrigo', 'Futebol do Rodrigo']);
  assert.equal(amb.noAmbiente(M, () => identificarTelefone('5511955550001')).nome, null);
  assert.equal(amb.noAmbiente(R, () => identificarTelefone('5511955550001')).nome, 'Beltrano do Rodrigo');

  const escopo = (id, numeros) => ({ id, principal: M, numeros, perfis: [] });
  const ver = async (sql, e) => (await consultar(sql, { ambiente: e })).linhas.map((l) => l.jid).sort();
  assert.ok(!(await ver('SELECT jid FROM wa_chats WHERE is_group = 1', escopo(M, [1]))).includes(SO_RODRIGO));
  assert.ok((await ver('SELECT jid FROM wa_chats WHERE is_group = 1', escopo(R, [2]))).includes(SO_RODRIGO));
  assert.ok(!(await ver('SELECT jid FROM wa_grupo_comentarios', escopo(M, [1]))).includes(SO_RODRIGO));
});

test('número compartilhado com outro ambiente: os grupos dele aparecem lá também', () => {
  db.run('INSERT INTO ambiente_numeros (ambiente_id, instance_id) VALUES (?, 2)', [M]);
  amb.recarregarAmbientes();
  assert.ok(jids(M, 1).includes(SO_RODRIGO));
  db.run('DELETE FROM ambiente_numeros');
  amb.recarregarAmbientes();
  assert.ok(!jids(M, 1).includes(SO_RODRIGO));
});
