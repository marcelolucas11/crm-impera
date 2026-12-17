// Logs do sistema: nomes dos erros, segredos cobertos, repetições numa linha só, erros da API com nome em português
// (e 502 do CRM saindo como 424 para o proxy não trocar), captura do console e o vigia de quedas.
import { prepararBanco } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

await prepararBanco();
const { run, get, all, exec } = await import('../src/db.js');
const logs = await import('../src/logs.js');
const cat = await import('../src/catalogoErros.js');
const { ErroHttp } = await import('../src/util.js');
const { salvarEstado, lerEstado } = await import('../src/estado.js');
const moduloLogs = (await import('../src/modules/logs/index.js')).default;

logs.ativarLogs();
const limpar = () => { exec('DELETE FROM logs_sistema'); logs.esquecerAbertos(); };
const linhas = () => all('SELECT * FROM logs_sistema ORDER BY id');

test('catálogo: dá nome em português aos erros mais comuns', () => {
  const casos = [
    ['O WhatsApp não aceitou a mensagem: Timed Out', 502, 'whatsapp', 'WA_NAO_RESPONDEU'],
    ['O WhatsApp não aceitou a mensagem: Connection Closed', 502, 'whatsapp', 'WA_CONEXAO_FECHADA'],
    ['[whatsapp #2] erro ao gravar mensagem: Bad MAC', null, null, 'WA_CRIPTOGRAFIA'],
    ['[calendly] erro na sincronização: TypeError: fetch failed', null, null, 'SEM_INTERNET_SERVIDOR'],
    ['SQLITE_BUSY: database is locked', null, null, 'BANCO_OCUPADO'],
    ['ENOSPC: no space left on device, write', null, null, 'DISCO_CHEIO'],
    ['A organização dessa chave está sem créditos de API.', 422, 'ia', 'IA_SEM_CREDITOS'],
    ['Failed to fetch', 0, 'navegador', 'SEM_CONEXAO'],
    ['Resposta 502 sem explicação do CRM', 502, 'navegador', 'CRM_FORA_DO_AR'],
    ['[tela] TypeError: Cannot read properties of undefined', null, 'navegador', 'TELA_ERRO'],
    ['[instagram] ciclo: OAuthException code 190', null, null, 'IG_ACESSO_EXPIROU'],
    ['[yayforms] erro ao processar: Cannot read properties of null', null, null, 'ERRO_DE_PROGRAMACAO'],
    ['Informe o nome', 400, 'servidor', 'NAO_CATALOGADO'],
  ];
  for (const [mensagem, status, origem, esperado] of casos) {
    assert.equal(cat.classificar({ mensagem, status, origem }).codigo, esperado, mensagem);
  }
  // "Timed Out" só é do WhatsApp quando veio do WhatsApp
  assert.equal(cat.classificar({ mensagem: '[ia] conversa: Timed Out' }).codigo, 'TEMPO_ESGOTADO');
  // Código de desconexão do WhatsApp → nome
  assert.equal(cat.codigoDaDesconexao(401), 'WA_DESCONECTADO_CELULAR');
  assert.equal(cat.codigoDaDesconexao(440), 'WA_ABERTO_EM_OUTRO_LUGAR');
  // 500 + "Stream Errored" é o WhatsApp fechando a conexão (volta sozinho), não sessão corrompida
  assert.equal(cat.codigoDaDesconexao(500, 'Stream Errored (ack)'), 'WA_ENCERROU_CONEXAO');
  assert.equal(cat.codigoDaDesconexao(500, 'Bad session'), 'WA_SESSAO_CORROMPIDA');
  for (const [mensagem, esperado] of [
    ['Número #1: Stream Errored (ack) (código 500)', 'WA_ENCERROU_CONEXAO'],
    ['Número #1: Stream Errored (conflict) (código 440)', 'WA_ABERTO_EM_OUTRO_LUGAR'],
    ['[whatsapp #1] importação pausada: O número desconectou no meio da importação.', 'WA_IMPORTACAO_PAUSADA'],
    ['Closing open session in favor of incoming prekey bundle', 'WA_CHAVES_RENOVADAS'],
  ]) {
    const e = cat.classificar({ mensagem, origem: 'whatsapp' });
    assert.equal(e.codigo, esperado, mensagem);
    if (esperado !== 'WA_ABERTO_EM_OUTRO_LUGAR') assert.equal(e.nivel, 'aviso', mensagem);
  }
  // Códigos únicos e todos com explicação
  const codigos = cat.CATALOGO.map((e) => e.codigo);
  assert.equal(new Set(codigos).size, codigos.length);
  for (const e of cat.CATALOGO) assert.ok(e.nome && e.significa && e.fazer && e.grupo, e.codigo);
});

test('texto para a tela: técnico vira nome + o que fazer, com o original entre parênteses', () => {
  const e = cat.classificar({ mensagem: 'O WhatsApp não aceitou a mensagem: Timed Out', origem: 'whatsapp' });
  const tela = cat.textoParaTela(e, 'O WhatsApp não aceitou a mensagem: Timed Out');
  assert.match(tela, /^WhatsApp não respondeu a tempo/);
  assert.match(tela, /\(O WhatsApp não aceitou a mensagem: Timed Out\)$/);
  // Mensagem já escrita para a pessoa fica igual
  const ia = cat.classificar({ mensagem: 'sem créditos de API', origem: 'ia' });
  assert.equal(cat.textoParaTela(ia, 'A organização está sem créditos de API.'), 'A organização está sem créditos de API.');
});

test('segredos são cobertos antes de gravar', () => {
  const t = logs.semSegredos('chave sk-ant-api03-abcdefGHIJ123 token=abc123secreto Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk "password":"minhaSenha"');
  assert.doesNotMatch(t, /abcdefGHIJ123|abc123secreto|minhaSenha|eyJzdWIi/);
  assert.match(t, /sk-ant-\*\*\*/);
});

test('o mesmo erro repetido vira uma linha só com o número de repetições', () => {
  limpar();
  for (let i = 0; i < 5; i++) logs.registrarLog({ mensagem: `[whatsapp #1] erro ao gravar mensagem ${1000 + i}: Bad MAC` });
  logs.registrarLog({ mensagem: '[calendly] erro na sincronização: fetch failed' });
  logs.gravarPendentes();
  // Mais uma depois da gravação: soma na mesma linha
  logs.registrarLog({ mensagem: '[whatsapp #1] erro ao gravar mensagem 2000: Bad MAC' });
  logs.gravarPendentes();
  const l = linhas();
  assert.equal(l.length, 2);
  const wa = l.find((x) => x.codigo === 'WA_CRIPTOGRAFIA');
  assert.equal(wa.repeticoes, 6);
  assert.equal(wa.origem, 'whatsapp');
  assert.equal(wa.nivel, 'aviso');
  assert.match(wa.mensagem, /2000/); // guarda a mensagem mais recente
  assert.equal(l.find((x) => x.origem === 'calendly').codigo, 'SEM_INTERNET_SERVIDOR');
});

test('console.error e console.warn viram logs (e o texto continua saindo no terminal)', () => {
  limpar();
  const original = { error: console.error, warn: console.warn };
  const saida = [];
  logs.consoleOriginal.error = (...a) => saida.push(a.join(' '));
  logs.consoleOriginal.warn = (...a) => saida.push(a.join(' '));
  try {
    logs.capturarConsole();
    const err = new Error('Connection Closed');
    console.error('[whatsapp #3] pedido de histórico falhou:', err);
    console.warn('[yayforms] assinatura inválida — cabeçalhos recebidos:', { x: 1 });
    console.error('[crm] erro não tratado (o servidor continua no ar):', 'Error: algo estranho\n    at f (a.js:1:1)\n    at g (b.js:2:2)');
  } finally {
    console.error = original.error;
    console.warn = original.warn;
  }
  logs.gravarPendentes();
  assert.equal(saida.length, 3);
  const l = linhas();
  const wa = l.find((x) => x.origem === 'whatsapp');
  assert.equal(wa.codigo, 'WA_CONEXAO_FECHADA');
  assert.match(wa.detalhe, /Connection Closed/);
  const yay = l.find((x) => x.origem === 'yayforms');
  assert.equal(yay.codigo, 'YAY_ASSINATURA');
  assert.equal(yay.nivel, 'aviso');
  const naoTratado = l.find((x) => x.codigo === 'ERRO_NAO_TRATADO');
  assert.ok(naoTratado);
  assert.doesNotMatch(naoTratado.mensagem, /\bat f\b/); // a pilha vai para o detalhe
  assert.match(naoTratado.detalhe, /at f \(a\.js/);
});

// Aplicativo mínimo com o mesmo tratamento de erros do servidor de verdade
function appDeTeste() {
  const app = express();
  app.use(express.json());
  app.use('/api', logs.errosDaApi);
  app.use((req, _res, next) => { req.user = { id: 1, name: 'Admin', role: 'admin' }; next(); });
  app.post('/api/whatsapp/conversas/x/mensagens', () => { throw new ErroHttp(502, 'O WhatsApp não aceitou a mensagem: Timed Out'); });
  app.post('/api/leads/novo', (_req, res) => res.status(400).json({ erro: 'Informe o nome' }));
  app.get('/api/ia/teste', (_req, res) => res.status(422).json({ erro: 'A organização dessa chave está sem créditos de API.' }));
  app.get('/api/quebrado', () => { throw new TypeError("Cannot read properties of undefined (reading 'x')"); });
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = Number(err.status) || 500;
    if (status >= 500) logs.logarErroDaRota(err, req, res, { status });
    const paraTela = status < 500 || err instanceof ErroHttp;
    res.status(status).json({ erro: paraTela ? err.message : 'Erro interno no servidor' });
  });
  return app;
}

async function comServidor(fn) {
  const servidor = appDeTeste().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const erroOriginal = logs.consoleOriginal.error;
  logs.consoleOriginal.error = () => {};
  try { await fn(base); } finally { logs.consoleOriginal.error = erroOriginal; servidor.close(); }
}

test('erro 502 do CRM sai como 424 com o nome do erro (o proxy da VPS não troca mais por "Erro 502")', async () => {
  limpar();
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'admin@t.com', 'x', 'admin')");
  await comServidor(async (base) => {
    const r = await fetch(`${base}/api/whatsapp/conversas/x/mensagens`, { method: 'POST' });
    assert.equal(r.status, 424);
    assert.equal(r.headers.get('x-status-original'), '502');
    const d = await r.json();
    assert.equal(d.codigo, 'WA_NAO_RESPONDEU');
    assert.match(d.erro, /^WhatsApp não respondeu a tempo/);

    // Aviso de preenchimento: volta igual e não vai para os logs
    const r2 = await fetch(`${base}/api/leads/novo`, { method: 'POST' });
    assert.equal(r2.status, 400);
    assert.equal((await r2.json()).erro, 'Informe o nome');

    // Erro de integração escrito em português: texto igual, mas fica nos logs com o nome
    const r3 = await fetch(`${base}/api/ia/teste`);
    assert.equal((await r3.json()).codigo, 'IA_SEM_CREDITOS');

    // Erro inesperado: a tela recebe "Erro interno" explicando onde ver o detalhe; o log guarda a pilha
    const r4 = await fetch(`${base}/api/quebrado`);
    assert.equal(r4.status, 500);
    assert.match((await r4.json()).erro, /Equipe e integrações → Logs/);
  });
  logs.gravarPendentes();
  const l = linhas();
  assert.equal(l.length, 3, JSON.stringify(l.map((x) => x.codigo)));
  const wa = l.find((x) => x.codigo === 'WA_NAO_RESPONDEU');
  assert.equal(wa.origem, 'whatsapp');
  assert.equal(wa.user_id, 1);
  assert.match(wa.contexto, /POST \/api\/whatsapp\/conversas\/x\/mensagens/);
  assert.ok(l.find((x) => x.codigo === 'IA_SEM_CREDITOS'));
  const bug = l.find((x) => x.codigo === 'ERRO_DE_PROGRAMACAO');
  assert.match(bug.detalhe, /TypeError/);
});

test('vigia de quedas: CRM que não se despediu vira "desligou sem avisar"; versão nova vira "atualizado"', () => {
  limpar();
  const doisMinAtras = new Date(Date.now() - 120000).toISOString();
  salvarEstado('crm_execucao', { pid: 1, inicio: doisMinAtras, ultimo_sinal: doisMinAtras, versao: '0.0.1', encerrou: false, rss_mb: 1900 });
  logs.iniciarMonitor();
  logs.pararMonitor();
  let l = linhas();
  const queda = l.find((x) => x.nivel === 'queda');
  assert.ok(['CRM_PAROU_SEM_AVISO', 'VPS_REINICIOU'].includes(queda.codigo));
  assert.match(queda.mensagem, /1900 MB/);
  assert.ok(l.find((x) => x.codigo === 'CRM_ATUALIZADO'));
  assert.ok(l.find((x) => x.codigo === 'CRM_LIGOU'));
  assert.equal(lerEstado('crm_execucao').encerrou, false);

  // Desligou direito: na próxima vez não há queda
  limpar();
  logs.registrarDesligamento('SIGTERM');
  assert.equal(lerEstado('crm_execucao').encerrou, true);
  limpar();
  logs.iniciarMonitor();
  logs.pararMonitor();
  l = linhas();
  assert.equal(l.filter((x) => x.nivel === 'queda').length, 0);
  assert.match(l.find((x) => x.codigo === 'CRM_LIGOU').mensagem, /parada anterior: desligado \(SIGTERM\)/);

  // Erro grave: "CRM caiu" com a causa
  limpar();
  logs.registrarQueda(new TypeError("Cannot read properties of undefined (reading 'id')"));
  const caiu = linhas().find((x) => x.codigo === 'CRM_CAIU');
  assert.equal(caiu.nivel, 'queda');
  assert.match(caiu.contexto, /Falha de programação/);
});

test('rotas: lista com nome em português, filtros, resumo, guia e erros vindos da tela', async () => {
  limpar();
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'admin@t.com', 'x', 'admin')");
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (2, 'Membro', 'membro@t.com', 'x', 'member')");
  logs.registrarLog({ mensagem: '[whatsapp #1] erro: Connection Closed' });
  logs.registrarLog({ nivel: 'info', origem: 'servidor', codigo: 'CRM_LIGOU', mensagem: 'Versão x.' });
  logs.gravarPendentes();

  const app = express();
  app.use(express.json());
  let usuario = 1;
  app.use((req, _res, next) => { req.session = { userId: usuario }; next(); });
  moduloLogs.register(app);
  const servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  const base = `http://127.0.0.1:${servidor.address().port}/api/logs`;
  try {
    let d = await (await fetch(`${base}?periodo=24h`)).json();
    assert.equal(d.logs.length, 1); // "problemas" (padrão) não mostra o CRM_LIGOU
    assert.equal(d.logs[0].nome, 'Conexão do WhatsApp fechada');
    assert.equal(d.logs[0].origem_nome, 'WhatsApp');
    assert.ok(d.logs[0].fazer);

    d = await (await fetch(`${base}?tipo=queda`)).json();
    assert.deepEqual(d.logs.map((x) => x.codigo), ['CRM_LIGOU']);

    d = await (await fetch(`${base}?tipo=tudo&busca=${encodeURIComponent('whatsapp fechada')}`)).json();
    assert.equal(d.logs.length, 1);

    // Erros que a tela viu sem o CRM responder (502 do proxy, sem internet)
    const r = await fetch(`${base}/navegador`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ erros: [{ status: 502, rota: '/api/whatsapp/conversas', metodo: 'POST', vezes: 3 }, { mensagem: 'Failed to fetch', status: 0 }] }),
    });
    assert.equal((await r.json()).guardados, 2);
    d = await (await fetch(`${base}?origem=navegador`)).json();
    assert.deepEqual(d.logs.map((x) => x.codigo).sort(), ['CRM_FORA_DO_AR', 'SEM_CONEXAO']);

    const resumo = await (await fetch(`${base}/resumo`)).json();
    assert.ok(resumo.saude.versao);
    assert.ok(resumo.contagem.erros_24h >= 2);
    assert.ok(resumo.frequentes.length >= 1);

    const guia = await (await fetch(`${base}/catalogo`)).json();
    assert.ok(guia.grupos.find((g) => g.id === 'whatsapp').itens.length > 5);

    // Membro sem a permissão "logs" não vê (mas pode mandar os erros da tela dele)
    usuario = 2;
    assert.equal((await fetch(base)).status, 403);
    assert.equal((await fetch(`${base}/navegador`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"erros":[]}' })).status, 200);
    assert.equal((await fetch(base, { method: 'DELETE' })).status, 403);

    usuario = 1;
    const apagar = await (await fetch(base, { method: 'DELETE' })).json();
    assert.ok(apagar.apagados >= 4);
    assert.deepEqual(linhas().map((x) => x.codigo), ['LOGS_APAGADOS']);
  } finally {
    servidor.close();
  }
});

test('limpeza: registros mais velhos que o prazo saem', () => {
  limpar();
  run(`INSERT INTO logs_sistema (criado_em, ultimo_em, nivel, origem, codigo, mensagem) VALUES (?, ?, 'erro', 'servidor', 'ERRO_INTERNO', 'velho')`,
    [new Date(Date.now() - 60 * 86400000).toISOString(), new Date(Date.now() - 60 * 86400000).toISOString()]);
  logs.registrarLog({ mensagem: 'ENOSPC: no space left' });
  logs.gravarPendentes();
  logs.limparAntigos();
  assert.deepEqual(linhas().map((x) => x.codigo), ['DISCO_CHEIO']);
  assert.equal(get('SELECT COUNT(*) AS n FROM logs_sistema').n, 1);
});
