// Login seguro (0.45.0): código por e-mail para trocar a senha, dois fatores e os ataques que eles precisam aguentar.
// O CRM sobe de verdade e manda e-mail por STARTTLS para um servidor falso nesta máquina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { subirCrm, SENHA } from './crm-de-teste.js';
import { ligarEmailFalso } from './servidor-email-falso.js';
import { codigoDoPasso, passoDe, conferirTotp, paraBase32, deBase32 } from '../src/modules/auth/totp.js';
import { validarConsulta } from '../src/modules/agente/consulta.js';

let crm;
let correio;
let n = 0;

before(async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-login-'));
  correio = await ligarEmailFalso(pasta);
  crm = await subirCrm({ pasta, extra: {
    EMAIL_HOST: 'localhost', EMAIL_PORTA: String(correio.porta), EMAIL_USUARIO: 'crm@teste.com', EMAIL_SENHA: 'senha-do-email', NODE_EXTRA_CA_CERTS: correio.certificado,
  } });
});
after(() => { crm?.desligar(); correio?.fechar(); });

const novaPessoa = () => {
  const email = `pessoa${++n}@teste.com`;
  crm.cli('criar-usuario', '--nome', 'Pessoa Teste', '--email', email, '--senha', SENHA);
  return email;
};
const outro = (codigo) => String((Number(codigo) + 1) % 1e6).padStart(6, '0');
// Código do aplicativo. O CRM não aceita o mesmo duas vezes, então cada uso nos testes pega o passo seguinte permitido.
const doApp = (segredo, mais = 0) => codigoDoPasso(segredo, passoDe() + mais);
const esquecerUltimoCodigo = () => crm.comBanco((db) => db.exec('UPDATE login_2fa SET ultimo_passo = 0'));

async function pedirCodigo(nav, email) {
  const antes = correio.recebidos.length;
  const r = await nav.post('/auth/esqueci', { email });
  assert.equal(r.status, 200, r.texto);
  return { r, mensagem: await correio.esperar(email, antes, (m) => m.codigo) };
}
async function ligar2fa(email) {
  const nav = crm.navegador();
  await nav.entrar(email);
  const { d } = await nav.post('/auth/2fa/iniciar', { senha: SENHA });
  const r = await nav.post('/auth/2fa/ativar', { codigo: doApp(d.segredo) });
  assert.equal(r.status, 200, r.texto);
  esquecerUltimoCodigo();
  return { nav, segredo: d.segredo, reserva: r.d.reserva };
}

// ---------------------------------------------------------------- esqueci minha senha

test('esqueci a senha: código chega por e-mail, troca a senha e derruba as sessões antigas', async () => {
  const email = novaPessoa();
  const antigo = crm.navegador();
  await antigo.entrar(email);
  const nav = crm.navegador();
  const { r, mensagem } = await pedirCodigo(nav, email);
  assert.match(mensagem.codigo, /^\d{6}$/);
  assert.ok(!mensagem.assunto.includes(mensagem.codigo), 'o assunto aparece na tela bloqueada do celular');
  assert.ok(!/https?:/.test(mensagem.corpo), 'sem links');
  assert.ok(!r.texto.includes(mensagem.codigo), 'o código não volta para o navegador');
  assert.equal((await nav.get('/auth/andamento')).d.etapa, 'codigo');
  assert.equal((await nav.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 200);
  assert.equal((await nav.get('/auth/andamento')).d.etapa, 'senha');
  assert.equal((await nav.post('/auth/esqueci/senha', { nova: 'curta' })).status, 400);
  assert.equal((await nav.post('/auth/esqueci/senha', { nova: 'senha-nova-da-pessoa' })).status, 200);
  assert.equal((await nav.get('/auth/me')).status, 401, 'trocar a senha não entra sozinho');
  assert.equal((await antigo.get('/auth/me')).status, 401, 'o aparelho que estava logado saiu');
  assert.equal((await crm.navegador().entrar(email)).status, 401);
  assert.equal((await crm.navegador().entrar(email, 'senha-nova-da-pessoa')).status, 200);
  // Uso único
  assert.equal((await nav.post('/auth/esqueci/senha', { nova: 'outra-senha-qualquer' })).status, 400);
});

test('e-mail só sai criptografado: antes do TLS passam apenas EHLO e STARTTLS', () => {
  assert.ok(correio.recebidos.length > 0);
  for (const linha of correio.semCifra) assert.match(linha, /^(EHLO|STARTTLS)/i);
});

test('servidor de e-mail sem criptografia: nada é enviado', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-sem-tls-'));
  const aberto = await ligarEmailFalso(pasta, { comTls: false });
  const c2 = await subirCrm({ pasta, extra: { EMAIL_HOST: 'localhost', EMAIL_PORTA: String(aberto.porta), EMAIL_USUARIO: 'a@b.com', EMAIL_SENHA: 'senha-do-email' } });
  try {
    const nav = c2.navegador();
    await nav.entrar('admin@teste.com');
    const r = await nav.post('/email/teste');
    assert.equal(r.status, 424);
    assert.equal(aberto.recebidos.length, 0);
    assert.ok(!aberto.semCifra.some((l) => /AUTH|MAIL|DATA/i.test(l)), 'nem a senha do e-mail saiu');
  } finally { c2.desligar(); aberto.fechar(); }
});

test('e-mail sem conta: mesma resposta, mesmo caminho, nenhum e-mail', async () => {
  const email = novaPessoa();
  const a = crm.navegador();
  const b = crm.navegador();
  const comConta = (await pedirCodigo(a, email)).r;
  const antes = correio.recebidos.length;
  const semConta = await b.post('/auth/esqueci', { email: 'ninguem@teste.com' });
  assert.equal(semConta.status, comConta.status);
  assert.equal(semConta.texto, comConta.texto);
  const errado = { codigo: '000000' };
  const ra = await a.post('/auth/esqueci/codigo', errado);
  const rb = await b.post('/auth/esqueci/codigo', errado);
  assert.deepEqual([rb.status, rb.texto], [ra.status, ra.texto]);
  // O limite de pedidos também é igual
  const limite = async (nav, e) => { const s = []; for (let i = 0; i < 4; i++) s.push((await nav.post('/auth/esqueci', { email: e })).status); return s; };
  assert.deepEqual(await limite(b, 'ninguem@teste.com'), await limite(a, email));
  assert.ok(!correio.recebidos.slice(antes).some((m) => m.para === 'ninguem@teste.com'));
});

test('F12: pular a etapa do código não troca a senha', async () => {
  const email = novaPessoa();
  const nav = crm.navegador();
  await pedirCodigo(nav, email);
  assert.equal((await nav.post('/auth/esqueci/senha', { nova: 'senha-do-invasor', etapa: 'senha', conferido: true, conferido_em: 1, user_id: 1 })).status, 400);
  assert.equal((await crm.navegador().post('/auth/esqueci/senha', { nova: 'senha-do-invasor' })).status, 400, 'sem pedido nenhum');
  assert.equal((await crm.navegador().entrar(email)).status, 200, 'a senha continua a mesma');
});

test('o código só vale no navegador que pediu', async () => {
  const email = novaPessoa();
  const { mensagem } = await pedirCodigo(crm.navegador(), email);
  const invasor = crm.navegador();
  assert.equal((await invasor.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 400);
  await pedirCodigo(invasor, email); // pede o dele: o código do outro pedido não serve
  assert.equal((await invasor.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 400);
});

test('adivinhar: 5 erros matam o código, mesmo mandando tudo ao mesmo tempo', async () => {
  const email = novaPessoa();
  const nav = crm.navegador();
  const { mensagem } = await pedirCodigo(nav, email);
  const r = await Promise.all(Array.from({ length: 12 }, () => nav.post('/auth/esqueci/codigo', { codigo: outro(mensagem.codigo) })));
  assert.equal(r.filter((x) => /Resta|acabaram/.test(x.d.erro)).length, 5, 'só 5 palpites foram conferidos');
  assert.equal((await nav.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 400, 'nem o certo vale mais');
});

test('no máximo 3 códigos por hora e 8 por dia para o mesmo e-mail, de qualquer endereço', async () => {
  const email = novaPessoa();
  const status = [];
  for (let i = 0; i < 4; i++) status.push((await crm.navegador().post('/auth/esqueci', { email })).status);
  assert.deepEqual(status, [200, 200, 200, 429]);
  const voltarNoTempo = () => crm.comBanco((db) => db.exec('UPDATE recuperacao_senha SET criado_em = criado_em - 3700000'));
  voltarNoTempo();
  for (let i = 0; i < 3; i++) assert.equal((await crm.navegador().post('/auth/esqueci', { email })).status, 200);
  voltarNoTempo();
  for (let i = 0; i < 2; i++) assert.equal((await crm.navegador().post('/auth/esqueci', { email })).status, 200);
  assert.equal((await crm.navegador().post('/auth/esqueci', { email })).status, 429, 'o 9º do dia não sai');
});

test('código vencido não vale; conta desativada não recebe código', async () => {
  const email = novaPessoa();
  const nav = crm.navegador();
  const { mensagem } = await pedirCodigo(nav, email);
  crm.comBanco((db) => db.exec('UPDATE recuperacao_senha SET expira_em = 1'));
  assert.equal((await nav.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 400);
  const desligada = novaPessoa();
  crm.comBanco((db) => db.prepare('UPDATE users SET active = 0 WHERE email = ?').run(desligada));
  assert.equal((await pedirCodigo(crm.navegador(), desligada)).mensagem, null);
});

test('senha trocada pelo administrador ou e-mail mudado: código que já tinha saído morre', async () => {
  const admin = crm.navegador();
  await admin.entrar('admin@teste.com');
  for (const mudanca of [{ senha: 'definida-pelo-adm' }, { email: 'endereco-novo@teste.com' }]) {
    const email = novaPessoa();
    const nav = crm.navegador();
    const { mensagem } = await pedirCodigo(nav, email);
    const id = crm.comBanco((db) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id);
    assert.equal((await admin.pedir('PATCH', `/users/${id}`, mudanca)).status, 200);
    assert.equal((await nav.post('/auth/esqueci/codigo', { codigo: mensagem.codigo })).status, 400);
  }
});

test('banco, logs e consultas da assistente não mostram o código nem o segredo', async () => {
  const email = novaPessoa();
  const { mensagem } = await pedirCodigo(crm.navegador(), email);
  const { segredo, reserva } = await ligar2fa(novaPessoa());
  const tudo = crm.comBanco((db) => JSON.stringify(['recuperacao_senha', 'login_2fa', 'login_2fa_reserva', 'sessions', 'logs_sistema', 'integration_state', 'ambiente_auditoria']
    .map((t) => db.prepare(`SELECT * FROM ${t}`).all()))) + crm.log();
  // O código é curto: procura como valor inteiro, não como pedaço de um horário
  assert.ok(!new RegExp(`(?<!\\d)${mensagem.codigo}(?!\\d)`).test(tudo));
  for (const s of [segredo, reserva[0], reserva[0].replace('-', '')]) assert.ok(!tudo.includes(s));
  for (const t of ['recuperacao_senha', 'login_2fa', 'login_2fa_reserva']) assert.throws(() => validarConsulta(`select * from ${t}`));
});

// ---------------------------------------------------------------- dois fatores

test('TOTP confere com os exemplos da RFC 6238', () => {
  const segredo = paraBase32(Buffer.from('12345678901234567890'));
  assert.equal(deBase32(segredo).toString(), '12345678901234567890');
  for (const [s, codigo] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
    assert.equal(codigoDoPasso(segredo, passoDe(s * 1000)), codigo);
    assert.equal(conferirTotp(segredo, codigo, { ms: s * 1000 }), passoDe(s * 1000));
    assert.equal(conferirTotp(segredo, codigo, { ms: s * 1000 + 90000 }), null, 'velho demais');
  }
});

test('2FA: ligar pede a senha; depois disso a senha sozinha não entra', async () => {
  const email = novaPessoa();
  const nav = crm.navegador();
  await nav.entrar(email);
  assert.equal((await nav.post('/auth/2fa/iniciar', { senha: 'errada-errada' })).status, 400);
  assert.equal((await nav.post('/auth/2fa/ativar', { codigo: '123456' })).status, 400);
  const outroAparelho = crm.navegador();
  await outroAparelho.entrar(email);
  const { d } = await nav.post('/auth/2fa/iniciar', { senha: SENHA });
  assert.match(d.qr, /^data:image\/png/);
  assert.equal((await crm.navegador().entrar(email)).d.user.email, email, 'enquanto não confirma, o login segue normal');
  const ativou = await nav.post('/auth/2fa/ativar', { codigo: doApp(d.segredo) });
  assert.equal(ativou.d.reserva.length, 8);
  assert.equal((await nav.get('/auth/me')).status, 200, 'este aparelho continua');
  assert.equal((await outroAparelho.get('/auth/me')).status, 401, 'o que entrou só com a senha sai');
  esquecerUltimoCodigo();

  const novo = crm.navegador();
  const r = await novo.entrar(email);
  assert.deepEqual(r.d, { dois_fatores: true }, 'a resposta não traz nenhum dado da conta');
  assert.equal((await novo.get('/auth/me')).status, 401);
  assert.equal((await novo.get('/auth/andamento')).d.etapa, '2fa');
  const codigo = doApp(d.segredo);
  const meio = novo.cookie();
  assert.equal((await novo.post('/auth/login/2fa', { codigo: codigo.replace(/(...)/, '$1 ') })).d.user.email, email);
  assert.equal((await novo.get('/auth/me')).status, 200);
  assert.notEqual(novo.cookie(), meio, 'a sessão troca de número ao terminar o login');

  const espiao = crm.navegador();
  await espiao.entrar(email);
  assert.equal((await espiao.post('/auth/login/2fa', { codigo })).status, 400, 'o mesmo código não vale duas vezes');
});

test('F12: forjar a sessão ou pular o segundo fator não entra', async () => {
  const email = novaPessoa();
  await ligar2fa(email);
  const semSenha = crm.navegador();
  assert.equal((await semSenha.post('/auth/login/2fa', { codigo: '123456', userId: 1 })).status, 401, 'sem passar pela senha');
  const nav = crm.navegador();
  await nav.entrar(email);
  assert.equal((await nav.post('/auth/2fa/desligar', { senha: SENHA })).status, 401, 'no meio do login não dá para desligar');
  const mexido = crm.navegador();
  mexido.usarCookie(nav.cookie().replace(/.{4}$/, 'AAAA'));
  assert.equal((await mexido.get('/auth/andamento')).d.etapa, null, 'cookie com a assinatura mexida não vale');
});

test('2FA: 5 erros bloqueiam por pessoa (em paralelo e em outro navegador), e o dono é avisado', async () => {
  const email = novaPessoa();
  const { segredo } = await ligar2fa(email);
  const nav = crm.navegador();
  await nav.entrar(email);
  const antes = correio.recebidos.length;
  const errado = outro(doApp(segredo));
  const r = await Promise.all(Array.from({ length: 9 }, () => nav.post('/auth/login/2fa', { codigo: errado })));
  assert.equal(r.filter((x) => x.status === 400).length, 4);
  assert.equal(r.filter((x) => x.status === 429).length, 5);
  const outroNav = crm.navegador();
  await outroNav.entrar(email);
  assert.equal((await outroNav.post('/auth/login/2fa', { codigo: doApp(segredo) })).status, 429, 'nem o certo passa durante o bloqueio');
  assert.ok(await correio.esperar(email, antes, (m) => /Tentativa de entrada/.test(m.assunto)));
  // Passou o tempo: o próximo bloqueio dobra
  crm.comBanco((db) => db.exec('UPDATE login_2fa SET bloqueado_ate = 1'));
  let ultimo;
  for (let i = 0; i < 5; i++) ultimo = await outroNav.post('/auth/login/2fa', { codigo: errado });
  assert.match(ultimo.d.erro, /30 minutos/);
});

test('código reserva entra uma vez só; códigos novos anulam os antigos', async () => {
  const email = novaPessoa();
  const { nav, segredo, reserva } = await ligar2fa(email);
  const a = crm.navegador();
  await a.entrar(email);
  assert.equal((await a.post('/auth/login/2fa', { codigo: reserva[0].toLowerCase() })).status, 200);
  const b = crm.navegador();
  await b.entrar(email);
  assert.equal((await b.post('/auth/login/2fa', { codigo: reserva[0] })).status, 400);
  assert.equal((await nav.get('/auth/2fa')).d.reserva, 7);
  const novos = await nav.post('/auth/2fa/reserva', { senha: SENHA, codigo: doApp(segredo) });
  assert.equal(novos.d.reserva.length, 8);
  assert.equal((await b.post('/auth/login/2fa', { codigo: reserva[1] })).status, 400);
  assert.equal((await b.post('/auth/login/2fa', { codigo: novos.d.reserva[0] })).status, 200);
});

test('recuperar a senha não pula o segundo fator; senha trocada derruba quem estava no meio do login', async () => {
  const email = novaPessoa();
  const { segredo } = await ligar2fa(email);
  const comSenhaVelha = crm.navegador();
  await comSenhaVelha.entrar(email);
  const nav = crm.navegador();
  const { mensagem } = await pedirCodigo(nav, email);
  await nav.post('/auth/esqueci/codigo', { codigo: mensagem.codigo });
  assert.equal((await nav.post('/auth/esqueci/senha', { nova: 'senha-recuperada-1' })).status, 200);
  assert.deepEqual((await nav.entrar(email, 'senha-recuperada-1')).d, { dois_fatores: true });
  assert.equal((await comSenhaVelha.post('/auth/login/2fa', { codigo: doApp(segredo) })).status, 401);
  assert.equal((await nav.post('/auth/login/2fa', { codigo: doApp(segredo) })).status, 200);
});

test('desligar o 2FA pede senha e código; ADM remove o dos outros, nunca o próprio', async () => {
  const email = novaPessoa();
  const { nav, segredo } = await ligar2fa(email);
  assert.equal((await nav.post('/auth/2fa/desligar', { senha: SENHA, codigo: outro(doApp(segredo)) })).status, 400);
  assert.equal((await nav.post('/auth/2fa/desligar', { senha: 'errada-errada', codigo: doApp(segredo) })).status, 400);
  assert.equal((await nav.post('/auth/2fa/desligar', { senha: SENHA, codigo: doApp(segredo) })).status, 200);
  assert.equal((await crm.navegador().entrar(email)).d.user.email, email);

  const perdido = novaPessoa();
  const { nav: funcionario } = await ligar2fa(perdido);
  const id = crm.comBanco((db) => db.prepare('SELECT id FROM users WHERE email = ?').get(perdido).id);
  assert.equal((await funcionario.pedir('DELETE', `/users/${id}/2fa`)).status, 403);
  const admin = crm.navegador();
  await admin.entrar('admin@teste.com');
  assert.equal((await admin.pedir('DELETE', '/users/1/2fa')).status, 400);
  assert.equal((await admin.get('/users')).d.users.find((u) => u.id === id).dois_fatores, true);
  assert.equal((await admin.pedir('DELETE', `/users/${id}/2fa`)).status, 200);
  assert.equal((await crm.navegador().entrar(perdido)).d.user.email, perdido);

  await ligar2fa(perdido);
  assert.match(crm.cli('remover-2fa', perdido), /removidos/);
  assert.equal((await crm.navegador().entrar(perdido)).d.user.email, perdido);
});

// ---------------------------------------------------------------- sessão aberta esquecida e configuração do e-mail

test('sessão aberta: mudar a própria senha ou o próprio e-mail exige a senha atual, com limite de tentativas', async () => {
  const admin = crm.navegador();
  await admin.entrar('admin@teste.com');
  assert.equal((await admin.pedir('PATCH', '/users/1', { senha: 'senha-do-invasor' })).status, 400);
  assert.equal((await admin.pedir('PATCH', '/users/1', { email: 'invasor@teste.com' })).status, 400);
  const status = [];
  for (let i = 0; i < 12; i++) status.push((await admin.post('/auth/senha', { atual: `palpite-${i}`, nova: 'senha-do-invasor' })).status);
  assert.equal(status.filter((s) => s === 400).length, 10);
  assert.equal(status.at(-1), 429);
});

test('cookie da sessão é httpOnly; respostas do login não ficam guardadas no navegador', async () => {
  const r = await crm.navegador().entrar(novaPessoa());
  assert.match(r.cookieBruto, /HttpOnly/i);
  assert.match(r.cookieBruto, /SameSite=Lax/i);
  assert.equal(r.cabecalhos.get('cache-control'), 'no-store');
});

test('e-mail do CRM: a senha nunca volta para a tela e não pode ser levada para outro servidor', async () => {
  const admin = crm.navegador();
  await admin.entrar('admin@teste.com');
  const r = await admin.get('/email');
  assert.equal(r.d.config.configurado, true);
  assert.ok(!r.texto.includes('senha-do-email'));
  assert.equal((await admin.post('/email/teste')).status, 200);
  // Endereços internos e portas estranhas não são aceitos pela tela
  for (const corpo of [{ host: '127.0.0.1', porta: 465 }, { host: 'localhost', porta: 465 }, { host: 'smtp.gmail.com', porta: 25 }]) {
    assert.equal((await admin.pedir('PUT', '/email', { usuario: 'a@b.com', senha: 'x', ...corpo })).status, 400);
  }
  // Configuração já salva na tela: trocar o servidor sem digitar a senha é recusado antes de qualquer conexão
  crm.comBanco((db) => db.prepare("INSERT OR REPLACE INTO integration_state (name, data, updated_at) VALUES ('email', ?, '')")
    .run(JSON.stringify({ host: 'smtp.gmail.com', porta: 465, usuario: 'a@b.com', remetente: 'a@b.com', senha: 'v1.x.y.z' })));
  const roubo = await admin.pedir('PUT', '/email', { host: 'smtp.do-invasor.com', porta: 465, usuario: 'a@b.com' });
  assert.equal(roubo.status, 400);
  assert.match(roubo.d.erro, /Digite a senha/);
  assert.equal((await admin.get('/email')).d.config.senha_perdida, true, 'senha que não abre é tratada como não configurada');
  assert.equal((await crm.navegador().post('/auth/esqueci', { email: 'admin@teste.com' })).status, 409);
});
