// Sessão do Instagram (login/): conectar cria ou reativa o perfil, busca da caixa e das solicitações, conversa antiga
// reaproveitada pelo @, envio, erros que param ou pausam, desconectar e a limpeza da conexão antiga (migração 035).
// O motor Python é falso aqui (o de verdade está em instagram-motor-web.test.js): nada sai da máquina.
import { prepararBanco, limparBanco } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await prepararBanco();
const { run, get, all, exec } = await import('../src/db.js');
const { lerEstado, salvarEstado } = await import('../src/estado.js');
const graph = await import('../src/modules/instagram/graph.js');
const perfis = await import('../src/modules/instagram/perfis.js');
const direct = await import('../src/modules/instagram/direct.js');
const login = await import('../src/modules/instagram/login/index.js');
const { limparGanchos, aoAcontecer } = await import('../src/ganchos.js');

const MEU_PK = '5550001';
const COOKIE = `${MEU_PK}%3AAbCdEfGhIjKlMn%3A12%3AAYxyz`;
const agoraUs = (minAtras = 0) => (Date.now() - minAtras * 60000) * 1000;

graph.definirDownloadFalso(async () => ({ buffer: Buffer.from('foto'), mime: 'image/jpeg' }));

// ------------------------------------------------------------------ motor falso
let caixa = [];
let pendentes = [];
let conta = { pk: MEU_PK, username: 'impera', nome: 'Impera Services' };
let erroNoProximo = null;
const pedidos = [];
login.definirMotorFalso(async (cmd, dados) => {
  pedidos.push({ cmd, ...dados });
  if (erroNoProximo) { const e = erroNoProximo; erroNoProximo = null; throw e; }
  if (cmd === 'entrar') return conta;
  if (cmd === 'sair') return {};
  if (cmd === 'inbox') return { threads: dados.pendentes ? pendentes : caixa, meu_pk: MEU_PK };
  if (cmd === 'thread') return { thread: caixa.find((t) => t.thread_id === dados.thread_id) };
  if (cmd === 'enviar_texto' || cmd === 'enviar_arquivo') return { mid: `enviada-${pedidos.length}`, thread_id: dados.thread_id || 't-novo' };
  return {};
});

const thread = ({ id = 't1', pk = '9001', username = 'fulano', itens = [], grupo = false, minAtras = 0 } = {}) => ({
  thread_id: id, grupo, pendente: false, ultima_us: agoraUs(minAtras), tem_mais: false,
  usuarios: [{ pk, username, nome: 'Fulano da Silva', foto: `https://cdn.exemplo/${pk}.jpg`, verificado: false }],
  itens,
});
const item = ({ mid, texto = null, deMim = false, minAtras = 0, ...resto }) => ({
  mid, de_mim: deMim, timestamp_us: agoraUs(minAtras), texto, anexos: [], story: null, nao_suportada: false, reacoes: [], resposta_mid: null, ...resto,
});

const pausa = (ms = 20) => new Promise((r) => { setTimeout(r, ms); });

async function preparar({ conectar = true } = {}) {
  await limparBanco();
  exec(`DELETE FROM ig_ia_sugestoes; DELETE FROM ig_ia; DELETE FROM ig_mensagens; DELETE FROM ig_conversas; DELETE FROM ig_contatos;
        DELETE FROM ig_registro; DELETE FROM ig_credenciais; DELETE FROM ig_perfis; DELETE FROM integration_state WHERE name LIKE 'instagram%';`);
  caixa = [];
  pendentes = [];
  conta = { pk: MEU_PK, username: 'impera', nome: 'Impera Services' };
  erroNoProximo = null;
  limparGanchos();
  if (conectar) {
    assert.equal(await login.conectar({ cookies: COOKIE }), 1);
    await pausa(); // importação inicial (caixa vazia)
  }
  pedidos.length = 0;
}

// ------------------------------------------------------------------ conectar

test('cookies: aceita a linha inteira ou só o sessionid e recusa o que não é sessão', () => {
  assert.equal(login.lerCookies(`sessionid=${COOKIE};`).sessionid, COOKIE);
  assert.equal(login.lerCookies(` "${COOKIE}" `).sessionid, COOKIE);
  assert.equal(login.lerCookies(COOKIE.replace(/%3A/g, ':')).sessionid, COOKIE);
  assert.deepEqual(login.lerCookies(`mid=M; csrftoken=C; outro=x; sessionid=${COOKIE}`).cookies, { csrftoken: 'C', mid: 'M' });
  assert.throws(() => login.lerCookies('abc'), /sessionid/);
});

test('conectar sem nenhum perfil no CRM: cria o perfil sozinho, com foto, e nunca mostra a sessão', async () => {
  await preparar({ conectar: false });
  conta.foto = 'https://cdn.exemplo/eu.jpg';
  const conectados = [];
  aoAcontecer('instagram:conectado', (d) => conectados.push(d));
  const id = await login.conectar({ cookies: `mid=MEUMID; sessionid=${COOKIE}` });
  await pausa();
  const p = perfis.obterPerfil(id);
  assert.equal(p.username, 'impera');
  assert.equal(p.nome, 'Impera Services');
  assert.equal(p.ativo, 1);
  assert.ok(perfis.arquivoFotoPerfil(id));
  assert.deepEqual(conectados, [{ perfilId: id }]);
  const tela = JSON.stringify([perfis.perfilPublico(p), login.situacao(id), perfis.ultimosRegistros()]);
  assert.doesNotMatch(tela, /AbCdEf|MEUMID/);
  assert.equal(login.situacao(id).conectado, true);
  // De novo (mesma conta, mesmo com o @ trocado): continua um perfil só
  conta.username = 'impera.services';
  assert.equal(await login.conectar({ cookies: COOKIE }), id);
  assert.equal(perfis.obterPerfil(id).username, 'impera.services');
  assert.equal(get('SELECT count(*) AS n FROM ig_perfis').n, 1);
});

test('conectar reativa o perfil que já existia com o mesmo @, com as conversas dele', async () => {
  await preparar({ conectar: false });
  run("INSERT INTO ig_perfis (id, ig_id, page_id, username, ativo, config) VALUES (7, '178', '100', 'Impera', 0, '{\"utm_contem\":\"ig\"}')");
  run("INSERT INTO ig_contatos (perfil_id, igsid, username) VALUES (7, 'ANTIGO', 'fulano')");
  run("INSERT INTO ig_conversas (id, perfil_id, igsid, ultima_em) VALUES (70, 7, 'ANTIGO', '2026-10-01T00:00:00.000Z')");
  caixa = [thread({ itens: [item({ mid: 'n1', texto: 'Voltei' })] })];
  assert.equal(await login.conectar({ cookies: COOKIE }), 7);
  await pausa();
  const p = perfis.obterPerfil(7);
  assert.equal(p.ativo, 1);
  assert.deepEqual(perfis.configDoPerfil(p), { utm_contem: 'ig', pk: MEU_PK });
  assert.equal(get("SELECT conversa_id FROM ig_mensagens WHERE mid = 'n1'").conversa_id, 70);
  assert.equal(get('SELECT nao_lidas FROM ig_conversas WHERE id = 70').nao_lidas, 0, 'importação não conta como não lida');
});

// ------------------------------------------------------------------ busca

test('busca: cria a conversa com @, nome e foto, grava texto/áudio/story/post e avisa a Alice só do que é novo', async () => {
  await preparar();
  const recebidas = [];
  aoAcontecer('instagram:recebida', (d) => recebidas.push(d));
  caixa = [
    thread({
      itens: [
        item({ mid: 'i4', texto: 'Quero anunciar minha ação', minAtras: 1 }),
        item({ mid: 'i3', anexos: [{ tipo: 'audio', url: 'https://cdn.exemplo/a.mp4', mime: 'audio/mp4' }], minAtras: 2 }),
        item({ mid: 'i2', texto: 'Que top!', story: { tipo: 'resposta', url: 'https://cdn.exemplo/story.jpg' }, minAtras: 3 }),
        item({ mid: 'i1', anexos: [{ tipo: 'reel', url: 'https://www.instagram.com/reel/ABC/' }], minAtras: 60 * 24 }),
      ],
    }),
    thread({ id: 'g1', pk: '777', grupo: true, itens: [item({ mid: 'gx', texto: 'grupo' })] }),
  ];
  const r = await login.sincronizar(1);
  assert.equal(r.conversas, 1);
  assert.equal(r.mensagens, 4);
  const c = get('SELECT * FROM ig_conversas');
  assert.equal(c.igsid, 'p9001');
  assert.equal(c.thread_id, 't1');
  assert.equal(c.nao_lidas, 4);
  const k = get('SELECT * FROM ig_contatos WHERE igsid = ?', ['p9001']);
  assert.equal(k.username, 'fulano');
  assert.equal(k.pk, '9001');
  const tipos = all('SELECT tipo FROM ig_mensagens ORDER BY timestamp').map((m) => m.tipo);
  assert.deepEqual(tipos, ['compartilhamento', 'story_resposta', 'audio', 'texto']);
  // A mensagem de ontem é histórico; as 3 recentes avisam a Alice
  await pausa();
  assert.equal(recebidas.length, 3);
  // Grupo não entra
  assert.equal(get('SELECT count(*) AS n FROM ig_conversas').n, 1);

  // Mesma caixa de novo: nada duplica
  const r2 = await login.sincronizar(1);
  assert.equal(r2.mensagens, 0);
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens').n, 4);
});

test('busca: quem já estava no CRM com o mesmo @ continua na mesma conversa', async () => {
  await preparar();
  run('INSERT INTO ig_contatos (perfil_id, igsid, username, atualizado_em) VALUES (1, ?, ?, ?)', ['ANTIGO', 'marcelo.c.lucas', new Date().toISOString()]);
  run('INSERT INTO ig_conversas (perfil_id, igsid, ultima_em) VALUES (1, ?, ?)', ['ANTIGO', new Date().toISOString()]);
  caixa = [thread({ pk: '4242', username: 'marcelo.c.lucas', itens: [item({ mid: 'x1', texto: 'Teste' })] })];
  await login.sincronizar(1);
  assert.equal(get('SELECT count(*) AS n FROM ig_conversas').n, 1);
  const c = get('SELECT * FROM ig_conversas');
  assert.equal(c.igsid, 'ANTIGO');
  assert.equal(c.thread_id, 't1');
  assert.equal(get('SELECT pk FROM ig_contatos WHERE igsid = ?', ['ANTIGO']).pk, '4242');
});

test('busca: solicitações de mensagem entram marcadas como pendentes; mensagem do celular para a Alice', async () => {
  await preparar();
  const humanas = [];
  aoAcontecer('instagram:humana', (d) => humanas.push(d));
  pendentes = [{ ...thread({ id: 'tp', pk: '8080', username: 'desconhecido', itens: [item({ mid: 'p1', texto: 'Oi, vi seu anúncio' })] }), pendente: true }];
  caixa = [thread({ itens: [item({ mid: 'c1', texto: 'Respondi pelo celular', deMim: true })] })];
  salvarEstado('instagram_login_1', { pendentes_em: null }); // a importação inicial já olhou as solicitações agora há pouco
  await login.sincronizar(1);
  const p = get("SELECT * FROM ig_conversas WHERE thread_id = 'tp'");
  assert.equal(p.pendente, 1);
  const minha = get("SELECT * FROM ig_mensagens WHERE mid = 'c1'");
  assert.equal(minha.de_mim, 1);
  assert.equal(minha.origem, 'celular');
  await pausa();
  assert.equal(humanas.length, 1);
  assert.ok(pedidos.some((x) => x.cmd === 'inbox' && x.pendentes));
});

// ------------------------------------------------------------------ envio

test('envio: responde conversa parada há dias e a busca seguinte não duplica', async () => {
  await preparar();
  caixa = [thread({ itens: [item({ mid: 'v1', texto: 'Oi', minAtras: 60 * 24 * 5 })], minAtras: 60 * 24 * 5 })];
  await login.sincronizar(1);
  const c = get('SELECT * FROM ig_conversas');
  const msgs = await direct.enviar(c.id, { texto: 'Oi! Tudo certo? Ainda tem interesse?' }, { origem: 'crm' });
  assert.equal(msgs.length, 1);
  const envio = pedidos.find((p) => p.cmd === 'enviar_texto');
  assert.equal(envio.thread_id, 't1');
  assert.equal(envio.sessionid, COOKIE);
  const gravada = get('SELECT * FROM ig_mensagens WHERE de_mim = 1');
  assert.equal(gravada.origem, 'crm');
  // A caixa agora traz a nossa mensagem (mesmo id): continua uma só
  caixa = [thread({ itens: [item({ mid: gravada.mid, texto: 'Oi! Tudo certo? Ainda tem interesse?', deMim: true }), item({ mid: 'v1', texto: 'Oi', minAtras: 60 * 24 * 5 })] })];
  await login.sincronizar(1);
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens WHERE de_mim = 1').n, 1);
});

test('envio: arquivo que não é foto, vídeo ou áudio é recusado com explicação', async () => {
  await preparar();
  caixa = [thread({ itens: [item({ mid: 'v1', texto: 'Oi' })] })];
  await login.sincronizar(1);
  const c = get('SELECT * FROM ig_conversas');
  await assert.rejects(direct.enviar(c.id, { arquivo: { caminho: '/tmp/x.pdf', mime: 'application/pdf', nome: 'x.pdf' } }), /foto, vídeo ou áudio/);
});

// ------------------------------------------------------------------ erros, relógio e desconectar

test('erros: sessão derrubada para o perfil (sem insistir); limite pausa 30 min; envio explica', async () => {
  await preparar();
  erroNoProximo = new login.ErroMotor('login_required', 'login');
  const r = await login.sincronizar(1);
  assert.equal(r.erro, 'login');
  let e = login.situacao(1);
  assert.equal(e.parado, true);
  assert.match(e.erro, /encerrou a sessão/);
  // Parado: o relógio não busca
  pedidos.length = 0;
  login.passo();
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox').length, 0);
  // Conectar de novo limpa
  await login.conectar({ cookies: COOKIE });
  await pausa();
  assert.equal(login.situacao(1).parado, false);

  erroNoProximo = new login.ErroMotor('Please wait a few minutes', 'limite');
  await login.sincronizar(1);
  e = login.situacao(1);
  assert.ok(e.pausado_ate);
  assert.equal(e.parado, false);
});

test('relógio: busca os perfis conectados no intervalo dos Ajustes; desligado, não busca', async () => {
  await preparar();
  login.passo(Date.now());
  await pausa();
  const primeira = pedidos.filter((p) => p.cmd === 'inbox' && !p.pendentes).length;
  assert.equal(primeira, 1);
  login.passo(Date.now() + 1000); // antes do intervalo: não busca
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && !p.pendentes).length, 1);
  login.passo(Date.now() + 60000);
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && !p.pendentes).length, 2);
  salvarEstado('instagram', { direct_ativo: false });
  login.passo(Date.now() + 600000);
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && !p.pendentes).length, 2);
});

test('desconectar: esquece a sessão, desliga a Alice e guarda as conversas', async () => {
  await preparar();
  caixa = [thread({ itens: [item({ mid: 'v1', texto: 'Oi' })] })];
  await login.sincronizar(1);
  run('UPDATE ig_perfis SET alice_ativa = 1');
  await login.desconectar(1);
  assert.ok(pedidos.some((p) => p.cmd === 'sair' && p.sessionid === COOKIE));
  assert.ok(!perfis.lerCredencial('login:1'));
  assert.equal(login.situacao(1).conectado, false);
  const p = perfis.obterPerfil(1);
  assert.deepEqual([p.ativo, p.alice_ativa], [0, 0]);
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens').n, 1);
  const c = get('SELECT id FROM ig_conversas');
  await assert.rejects(direct.enviar(c.id, { texto: 'oi' }), /desconectado/);
});

test('migração 035: apaga os restos da conexão antiga e mantém conversas, ajustes e o token das estatísticas', async () => {
  await preparar();
  caixa = [thread({ itens: [item({ mid: 'v1', texto: 'Oi' })] })];
  await login.sincronizar(1);
  salvarEstado('instagram', { app_id: '123', app_secret: 'segredo', verify_token: 'v', coleta_hora: '05:00' });
  run("INSERT INTO ig_credenciais (chave, token) VALUES ('usuario', 'EAAUSUARIO')");
  run("UPDATE ig_perfis SET config = json_set(config, '$.direct_motor', 'login', '$.utm_contem', 'ig')");
  run("INSERT INTO ig_ia (conversa_id, status, motivo) VALUES ((SELECT id FROM ig_conversas), 'janela_fechada', 'prazo')");
  exec(fs.readFileSync(new URL('../migrations/035_instagram_sem_app_da_meta.sql', import.meta.url), 'utf8'));
  assert.deepEqual(lerEstado('instagram'), { coleta_hora: '05:00' });
  assert.deepEqual(all('SELECT chave FROM ig_credenciais').map((x) => x.chave), ['usuario']);
  assert.equal(login.situacao(1).conectado, false);
  assert.deepEqual(perfis.configDoPerfil(perfis.obterPerfil(1)), { pk: MEU_PK, utm_contem: 'ig' });
  assert.equal(get('SELECT status FROM ig_ia').status, 'ativa');
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens').n, 1);
});
