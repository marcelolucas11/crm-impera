// Sessão do Instagram (login/): conectar cria ou reativa o perfil, busca das quatro pastas, mensagens que vêm só como aviso,
// histórico de 90 dias, conversa antiga reaproveitada pelo @, lead reconhecido pelo @, envio, erros que param ou pausam,
// desconectar e a limpeza da conexão antiga (migração 035).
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
const { passoDoHistorico } = await import('../src/modules/instagram/login/historico.js');
const { criarLead } = await import('../src/modules/leads/service.js');
const { limparGanchos, aoAcontecer } = await import('../src/ganchos.js');

const MEU_PK = '5550001';
const COOKIE = `${MEU_PK}%3AAbCdEfGhIjKlMn%3A12%3AAYxyz`;
const agoraUs = (minAtras = 0) => (Date.now() - minAtras * 60000) * 1000;

graph.definirDownloadFalso(async () => ({ buffer: Buffer.from('foto'), mime: 'image/jpeg' }));

// ------------------------------------------------------------------ motor falso
let caixa = [];
let outras = {}; // pasta → conversas (solicitacoes, ocultas)
let inteiras = {}; // thread_id → páginas de mensagens, da mais nova para a mais antiga
let paginasDaCaixa = {}; // cursor → { threads, cursor }
let falharPasta = null;
let conta = { pk: MEU_PK, username: 'impera', nome: 'Impera Services' };
let erroNoProximo = null;
const pedidos = [];
login.definirMotorFalso(async (cmd, dados) => {
  pedidos.push({ cmd, ...dados });
  if (erroNoProximo) { const e = erroNoProximo; erroNoProximo = null; throw e; }
  if (cmd === 'entrar') return conta;
  if (cmd === 'sair') return {};
  if (cmd === 'inbox') {
    if (dados.pasta === falharPasta) throw new login.ErroMotor('HTTP 404', 'recusada');
    if (dados.cursor) return { ...paginasDaCaixa[dados.cursor], meu_pk: MEU_PK };
    if (dados.pasta !== 'principal') return { threads: outras[dados.pasta] || [], cursor: null, meu_pk: MEU_PK };
    return { threads: caixa, cursor: paginasDaCaixa.p2 ? 'p2' : null, meu_pk: MEU_PK };
  }
  if (cmd === 'mensagens') {
    const n = Number(dados.cursor || 0);
    const paginas = inteiras[dados.thread_id] || [caixa.find((t) => t.thread_id === dados.thread_id)?.itens || []];
    return { itens: paginas[n] || [], cursor: n + 1 < paginas.length ? String(n + 1) : null, meu_pk: MEU_PK };
  }
  if (cmd === 'enviar_texto' || cmd === 'enviar_arquivo') return { mid: `enviada-${pedidos.length}`, thread_id: dados.thread_id || 't-novo' };
  return {};
});

const thread = ({ id = 't1', pk = '9001', username = 'fulano', itens = [], grupo = false, minAtras = 0, pasta = null } = {}) => ({
  thread_id: id, grupo, pasta, ultima_us: agoraUs(minAtras), cursor: null,
  usuarios: [{ pk, username, nome: 'Fulano da Silva', foto: `https://cdn.exemplo/${pk}.jpg`, verificado: false }],
  itens,
});
const item = ({ mid, texto = null, deMim = false, minAtras = 0, ...resto }) => ({
  mid, de_mim: deMim, timestamp_us: agoraUs(minAtras), texto, anexos: [], story: null, nao_suportada: false, reacoes: [], resposta_mid: null, ...resto,
});

/** Roda o histórico até não haver mais o que buscar (sem esperar as pausas) */
async function historicoInteiro(maximo = 40) {
  let agoraMs = Date.now();
  for (let i = 0; i < maximo && !lerEstado('instagram_historico_1')?.concluido_em; i++) await passoDoHistorico(1, (agoraMs += 60000));
}
const pastaDe = (threadId) => get('SELECT pasta FROM ig_conversas WHERE thread_id = ?', [threadId])?.pasta;
const olharPastasDeNovo = () => salvarEstado('instagram_login_1', { solicitacoes_em: null, ocultas_em: null });

const pausa = (ms = 20) => new Promise((r) => { setTimeout(r, ms); });

async function preparar({ conectar = true } = {}) {
  await limparBanco();
  exec(`DELETE FROM ig_ia_sugestoes; DELETE FROM ig_ia; DELETE FROM ig_mensagens; DELETE FROM ig_conversas; DELETE FROM ig_contatos;
        DELETE FROM ig_registro; DELETE FROM ig_credenciais; DELETE FROM ig_perfis; DELETE FROM integration_state WHERE name LIKE 'instagram%';`);
  caixa = [];
  outras = {};
  inteiras = {};
  paginasDaCaixa = {};
  falharPasta = null;
  conta = { pk: MEU_PK, username: 'impera', nome: 'Impera Services' };
  erroNoProximo = null;
  limparGanchos();
  if (conectar) {
    assert.equal(await login.conectar({ cookies: COOKIE }), 1);
    await pausa(); // importação inicial (caixa vazia)
    salvarEstado('instagram_login_1', { historico_em: new Date(Date.now() - 3600e3).toISOString() }); // conectado há uma hora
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
  assert.equal(c.nao_lidas, 3, 'a de ontem é de antes de conectar: não conta');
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

test('busca: solicitações entram na pasta delas; mensagem do celular para a Alice', async () => {
  await preparar();
  const humanas = [];
  aoAcontecer('instagram:humana', (d) => humanas.push(d));
  outras.solicitacoes = [thread({ id: 'tp', pk: '8080', username: 'desconhecido', itens: [item({ mid: 'p1', texto: 'Oi, vi seu anúncio' })] })];
  caixa = [thread({ itens: [item({ mid: 'c1', texto: 'Respondi pelo celular', deMim: true })] })];
  olharPastasDeNovo(); // a importação inicial já olhou as solicitações agora há pouco
  await login.sincronizar(1);
  const p = get("SELECT * FROM ig_conversas WHERE thread_id = 'tp'");
  assert.equal(p.pasta, 'solicitacoes');
  const minha = get("SELECT * FROM ig_mensagens WHERE mid = 'c1'");
  assert.equal(minha.de_mim, 1);
  assert.equal(minha.origem, 'celular');
  await pausa();
  assert.equal(humanas.length, 1);
  assert.ok(pedidos.some((x) => x.cmd === 'inbox' && x.pasta === 'solicitacoes'));
});

test('pastas: principal, geral, solicitações e ocultas separadas, com contagem; mudar de pasta no app muda no CRM', async () => {
  await preparar();
  const g = thread({ id: 'tg', pk: '7001', username: 'na.geral', pasta: 'geral', itens: [item({ mid: 'g1', texto: 'Oi' })] });
  caixa = [thread({ itens: [item({ mid: 'c1', texto: 'Oi' })] }), g]; // a caixa principal traz a Geral marcada
  outras = {
    solicitacoes: [thread({ id: 'ts', pk: '7002', username: 'pediu', itens: [item({ mid: 's1', texto: 'Oi' })] })],
    ocultas: [thread({ id: 'to', pk: '7003', username: 'spam', itens: [item({ mid: 'o1', texto: 'Ganhe dinheiro' })] })],
  };
  olharPastasDeNovo();
  await login.sincronizar(1);
  assert.deepEqual(['t1', 'tg', 'ts', 'to'].map(pastaDe), ['principal', 'geral', 'solicitacoes', 'ocultas']);
  const nomes = (pasta) => direct.listarConversas({ pasta }).conversas.map((c) => c.username).sort();
  assert.deepEqual(nomes('todas'), ['fulano', 'na.geral', 'pediu']);
  assert.deepEqual(nomes('ocultas'), ['spam']);
  assert.deepEqual(direct.listarConversas({}).pastas.geral, { total: 1, nao_lidas: 1 });
  assert.deepEqual([direct.listarConversas({}).pastas.todas, direct.naoLidasDoPerfil(1)], [{ total: 3, nao_lidas: 3 }, 3]);

  // No app: tirou da Geral e aceitou a solicitação
  caixa = [caixa[0], { ...g, pasta: null }, thread({ id: 'ts', pk: '7002', username: 'pediu', itens: [item({ mid: 's1', texto: 'Oi' })] })];
  outras = { solicitacoes: [], ocultas: outras.ocultas };
  olharPastasDeNovo();
  await login.sincronizar(1);
  assert.deepEqual(['tg', 'ts', 'to'].map(pastaDe), ['principal', 'principal', 'ocultas']);
  // Lead do formulário que o Instagram escondeu: aparece em "Todas" e conta como não lida
  const lead = criarLead({ name: 'Escondido', phone: null, source: 'yayforms', extra: { respostas: [{ titulo: 'Qual o seu Instagram?', valor: '@spam' }] } });
  direct.ligarConversaDoFormulario(lead);
  assert.ok(nomes('todas').includes('spam'));
  assert.equal(direct.naoLidasDoPerfil(1), 4);
});

test('solicitação antiga que só entrou agora não vira "não lida"; a migração 040 conserta as que já viraram', async () => {
  await preparar();
  outras.solicitacoes = [thread({ id: 'ts', pk: '7002', username: 'pediu', minAtras: 60 * 24 * 20, itens: [item({ mid: 's1', texto: 'Oi', minAtras: 60 * 24 * 20 })] })];
  olharPastasDeNovo();
  await login.sincronizar(1);
  assert.equal(get('SELECT nao_lidas FROM ig_conversas').nao_lidas, 0);
  run('UPDATE ig_conversas SET nao_lidas = 2');
  exec(fs.readFileSync(new URL('../migrations/040_instagram_nao_lidas_antigas.sql', import.meta.url), 'utf8'));
  assert.equal(get('SELECT nao_lidas FROM ig_conversas').nao_lidas, 0);
});

test('pasta que não abre: as outras continuam, a tela avisa e o CRM espera 30 min para tentar de novo', async () => {
  await preparar();
  falharPasta = 'solicitacoes';
  olharPastasDeNovo();
  caixa = [thread({ itens: [item({ mid: 'c1', texto: 'Oi' })] })];
  assert.equal((await login.sincronizar(1)).mensagens, 1);
  assert.deepEqual(login.situacao(1).pastas_falhando, ['solicitacoes']);
  pedidos.length = 0;
  salvarEstado('instagram_login_1', { solicitacoes_em: new Date(Date.now() - 10 * 60000).toISOString() });
  await login.sincronizar(1);
  assert.ok(!pedidos.some((p) => p.pasta === 'solicitacoes'));
});

test('foto, áudio e post que a caixa traz só como aviso: busca a conversa e grava o conteúdo', async () => {
  await preparar();
  const recebidas = [];
  aoAcontecer('instagram:recebida', (d) => recebidas.push(get('SELECT tipo FROM ig_mensagens WHERE id = ?', [d.mensagemId]).tipo));
  caixa = [thread({ itens: [item({ mid: 'a1', texto: 'Fulano enviou uma mensagem de voz.', nao_suportada: true, incompleta: true })] })];
  inteiras.t1 = [[
    item({ mid: 'a1', anexos: [{ tipo: 'audio', url: 'https://cdn.exemplo/a.mp4', mime: 'audio/mp4' }] }),
    item({ mid: 'a0', anexos: [{ tipo: 'reel', url: 'https://www.instagram.com/reel/ABC/', previa: 'https://cdn.exemplo/capa.jpg', nome: 'Meu reel' }], minAtras: 1 }),
  ]];
  await login.sincronizar(1);
  await pausa(50);
  assert.deepEqual(all('SELECT tipo, texto FROM ig_mensagens ORDER BY timestamp').map((m) => ({ ...m })), [{ tipo: 'compartilhamento', texto: null }, { tipo: 'audio', texto: null }]);
  assert.deepEqual(recebidas, ['compartilhamento', 'audio'], 'a Alice já recebe o áudio, não o aviso');
  const reel = direct.mensagensDaConversa(get('SELECT id FROM ig_conversas').id).mensagens[0].anexos[0];
  assert.deepEqual([reel.pronto, reel.link, reel.nome], [true, 'https://www.instagram.com/reel/ABC/', 'Meu reel']);
  assert.ok(get('SELECT historico_em FROM ig_conversas').historico_em, 'coube numa página: não há histórico a buscar');
});

// ------------------------------------------------------------------ histórico

const DIA = 60 * 24;

test('histórico: traz as conversas e as mensagens de 90 dias, completa os avisos antigos e não conta como não lida', async () => {
  await preparar();
  // Como estava antes da 0.53.0: 1 conversa com a foto guardada só como aviso
  caixa = [thread({ itens: [item({ mid: 'n1', texto: 'Fulano enviou uma foto.', nao_suportada: true })] })];
  await login.sincronizar(1);
  run('UPDATE ig_conversas SET historico_em = NULL, nao_lidas = 0');
  assert.equal(get("SELECT tipo FROM ig_mensagens WHERE mid = 'n1'").tipo, 'texto');
  inteiras.t1 = [
    [item({ mid: 'n1', anexos: [{ tipo: 'imagem', url: 'https://cdn.exemplo/f.jpg' }] }), item({ mid: 'n2', texto: 'Oi', deMim: true, minAtras: 10 * DIA })],
    [item({ mid: 'n3', texto: 'Quero anunciar', minAtras: 50 * DIA })],
    [item({ mid: 'n4', texto: 'Olá', minAtras: 95 * DIA })],
    [item({ mid: 'n5', texto: 'Muito antiga', minAtras: 200 * DIA })],
  ];
  paginasDaCaixa = {
    p2: { threads: [thread({ id: 't2', pk: '9002', username: 'dois', minAtras: 60 * DIA, itens: [item({ mid: 'x1', texto: 'E aí', minAtras: 60 * DIA })] })], cursor: 'p3' },
    p3: { threads: [thread({ id: 't3', pk: '9003', username: 'tres', minAtras: 100 * DIA, itens: [item({ mid: 'y1', texto: 'Antiga', minAtras: 100 * DIA })] })], cursor: 'p4' },
    p4: { threads: [thread({ id: 't4', pk: '9004', username: 'quatro', minAtras: 300 * DIA })], cursor: null },
  };
  inteiras.t2 = [[item({ mid: 'x1', texto: 'E aí', minAtras: 60 * DIA })]];
  inteiras.t3 = [[item({ mid: 'y1', texto: 'Antiga', minAtras: 100 * DIA })]];
  const avisos = [];
  aoAcontecer('instagram:recebida', (d) => avisos.push(d));
  await historicoInteiro();
  await pausa(50);
  assert.deepEqual(all('SELECT username FROM ig_contatos ORDER BY username').map((c) => c.username), ['dois', 'fulano', 'tres'], 'para de listar ao passar dos 90 dias');
  const t1 = get("SELECT * FROM ig_conversas WHERE thread_id = 't1'");
  assert.deepEqual(all('SELECT mid, tipo FROM ig_mensagens WHERE conversa_id = ? ORDER BY timestamp', [t1.id]).map((m) => `${m.mid} ${m.tipo}`), ['n4 texto', 'n3 texto', 'n2 texto', 'n1 imagem']);
  assert.ok(JSON.parse(get("SELECT anexos FROM ig_mensagens WHERE mid = 'n1'").anexos)[0].local);
  assert.equal(get('SELECT sum(nao_lidas) AS n FROM ig_conversas').n, 0);
  assert.equal(avisos.length, 0, 'a Alice não acorda com mensagem antiga');
  const h = login.situacao(1).historico;
  assert.ok(h.concluido_em);
  assert.deepEqual([h.feitas, h.total], [3, 3]);
  assert.match(get("SELECT detalhe FROM ig_registro WHERE detalhe LIKE 'Histórico%'").detalhe, /90 dias pronto: 3 conversa/);

  // Botão "Buscar mais antigas": continua de onde parou, até acabar
  assert.equal(direct.conversaCompleta(t1.id).historico.tem_mais, true);
  assert.deepEqual(await login.buscarMaisAntigas(t1.id), { novas: 1, tem_mais: false });
  assert.equal(direct.conversaCompleta(t1.id).historico.tem_mais, false);
  assert.deepEqual(await login.buscarMaisAntigas(t1.id), { novas: 0, tem_mais: false });
});

test('histórico: mais dias nos Ajustes continua de onde parou; limite do Instagram pausa e não perde o lugar', async () => {
  await preparar();
  caixa = [thread({ itens: [item({ mid: 'n1', texto: 'Oi' })] })];
  inteiras.t1 = [[item({ mid: 'n1', texto: 'Oi' }), item({ mid: 'n2', texto: 'b', minAtras: 100 * DIA })], [item({ mid: 'n3', texto: 'c', minAtras: 150 * DIA })]];
  await login.sincronizar(1);
  await historicoInteiro();
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens').n, 2);
  salvarEstado('instagram', { historico_dias: 120 });
  erroNoProximo = new login.ErroMotor('429', 'limite');
  await passoDoHistorico(1, Date.now() + 10 * 60000);
  assert.ok(login.situacao(1).pausado_ate);
  await historicoInteiro();
  assert.deepEqual(all('SELECT mid FROM ig_mensagens ORDER BY timestamp').map((m) => m.mid), ['n3', 'n2', 'n1']);
});

test('histórico: mensagem que já tinha vindo pela API oficial (outro id) não duplica', async () => {
  await preparar();
  const quando = new Date(Date.now() - 20 * DIA * 60000);
  quando.setMilliseconds(0);
  caixa = [thread({ itens: [item({ mid: 'mid.$novo', texto: 'Recente' })] })];
  await login.sincronizar(1);
  const c = get('SELECT id FROM ig_conversas').id;
  run("INSERT INTO ig_mensagens (conversa_id, mid, de_mim, tipo, texto, timestamp) VALUES (?, 'aWdfZAG1f', 0, 'nao_suportada', NULL, ?)", [c, quando.toISOString()]);
  run('UPDATE ig_conversas SET historico_em = NULL');
  inteiras.t1 = [[item({ mid: 'mid.$novo', texto: 'Recente' }), { ...item({ mid: 'mid.$velho', anexos: [{ tipo: 'imagem', url: 'https://cdn.exemplo/v.jpg' }] }), timestamp_us: (quando.getTime() + 437) * 1000 }]];
  await historicoInteiro();
  assert.deepEqual(all('SELECT mid, tipo FROM ig_mensagens ORDER BY timestamp').map((m) => `${m.mid} ${m.tipo}`), ['mid.$velho imagem', 'mid.$novo texto']);
});

// ------------------------------------------------------------------ quem é: o @ do formulário

test('@ dentro da resposta do formulário', () => {
  for (const [texto, esperado] of [['@Fulano.Rifas', 'fulano.rifas'], ['https://www.instagram.com/fulano_01/?igsh=x', 'fulano_01'], ['fulano', 'fulano'], ['João, @joao.sorteios', 'joao.sorteios'], ['não tenho', null], ['', null]]) {
    assert.equal(direct.arrobaDoTexto(texto), esperado, texto);
  }
});

test('quem preencheu o formulário com este @ é ligado ao lead sozinho, venha antes o Direct ou o formulário', async () => {
  await preparar();
  const comArroba = (valor, name) => criarLead({ name, phone: null, source: 'yayforms', extra: { respostas: [{ titulo: 'Qual seu nome?', valor: 'fulano' }, { titulo: 'Qual seu instagram?', valor }] } });
  comArroba('@fulano.outro', 'Parecido');
  const lead = comArroba('https://instagram.com/Fulano', 'Fulano Lead');
  caixa = [thread({ itens: [item({ mid: 'c1', texto: 'Oi' })] }), thread({ id: 't2', pk: '9002', username: 'depois', itens: [item({ mid: 'c2', texto: 'Oi' })] })];
  await login.sincronizar(1);
  assert.equal(get("SELECT lead_id FROM ig_conversas WHERE thread_id = 't1'").lead_id, lead);
  assert.equal(get("SELECT lead_id FROM ig_conversas WHERE thread_id = 't2'").lead_id, null);
  assert.equal(JSON.parse(get("SELECT data FROM lead_events WHERE type = 'instagram_ligado'").data).origem, 'arroba');
  const novo = comArroba('@depois', 'Depois');
  direct.ligarConversaDoFormulario(novo);
  assert.equal(get("SELECT lead_id FROM ig_conversas WHERE thread_id = 't2'").lead_id, novo);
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
  salvarEstado('instagram_historico_1', { dias: 90, concluido_em: new Date().toISOString() }); // só a busca normal
  login.passo(Date.now());
  await pausa();
  const primeira = pedidos.filter((p) => p.cmd === 'inbox' && p.pasta === 'principal').length;
  assert.equal(primeira, 1);
  login.passo(Date.now() + 1000); // antes do intervalo: não busca
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && p.pasta === 'principal' && !p.cursor).length, 1);
  login.passo(Date.now() + 60000);
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && p.pasta === 'principal' && !p.cursor).length, 2);
  salvarEstado('instagram', { direct_ativo: false });
  login.passo(Date.now() + 600000);
  await pausa();
  assert.equal(pedidos.filter((p) => p.cmd === 'inbox' && p.pasta === 'principal' && !p.cursor).length, 2);
  // Entre uma busca e outra, o relógio anda o histórico
  salvarEstado('instagram', { direct_ativo: true });
  salvarEstado('instagram_historico_1', { dias: 0, concluido_em: null });
  pedidos.length = 0;
  salvarEstado('instagram_login_1', { proxima_em: new Date(Date.now() + 700000).toISOString() });
  login.passo(Date.now() + 610000);
  await pausa();
  assert.equal(pedidos.length, 1);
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
