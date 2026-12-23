// Aba Conectar: login com @ e senha no navegador temporário, contra um instagram.com falso.
// Instala o navegador de verdade (~100 MB): IG_TESTE_NAVEGADOR=1 IG_TESTE_VENV=/caminho/da/venv npm test. Sem isso, é pulado.
import { prepararBanco } from './ajuda.js';
import { siteFalso } from './ig-site-falso.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VENV = process.env.IG_TESTE_VENV;
const pular = VENV && process.env.IG_TESTE_NAVEGADOR ? false : 'defina IG_TESTE_NAVEGADOR=1 e IG_TESTE_VENV';
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-entrar-'));
const falso = await siteFalso();
Object.assign(process.env, { IG_LOGIN_DIR: pasta, IG_WEB_SITE: falso.url, IG_NAVEGADOR_BAIXADO: '1', IG_NAVEGADOR_ESPERA_MS: '2500' });
await prepararBanco();
const { run, get, all } = await import('../src/db.js');
const privado = await import('../src/modules/instagram/privado/index.js');
const nav = await import('../src/modules/instagram/privado/navegador.js');
if (VENV) {
  fs.symlinkSync(VENV, path.join(pasta, 'venv'));
  fs.writeFileSync(path.join(pasta, 'instalado.json'), JSON.stringify({ biblioteca: 'curl_cffi', versao: privado.VERSAO_BIBLIOTECA }));
}
run("INSERT INTO ig_perfis (id, ig_id, page_id, username, historico_direct_em) VALUES (1, '178', '100', 'impera', ?)", [new Date().toISOString()]);
after(async () => { await nav.parar(); privado.pararMotor(); falso.fechar(); fs.rmSync(pasta, { recursive: true, force: true }); });

async function ate(fases, ms = 240000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const e = nav.estado(1);
    if (fases.includes(e.fase)) return e;
    await new Promise((r) => { setTimeout(r, 150); });
  }
  throw new Error(`parou em ${JSON.stringify(nav.estado(1))}`);
}
const temporarias = () => fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith('crm-ig-')).length;

test('pede @ e senha', () => {
  assert.throws(() => nav.entrar(1, 1, { usuario: '', senha: '' }), /senha/);
  assert.equal(nav.estado(1).fase, 'parado');
});

test('senha errada: mostra a página do Instagram, sem tentar de novo; outra pessoa não vê nem mexe', { skip: pular }, async () => {
  const antes = temporarias();
  nav.entrar(1, 1, { usuario: '@impera', senha: 'errada' });
  await ate(['tela']);
  assert.equal(falso.visto.usuario, 'impera');
  await new Promise((r) => { setTimeout(r, 1500); });
  assert.equal(falso.visto.logins, 1);
  const jpg = await nav.quadro(1);
  assert.equal(jpg.subarray(0, 2).toString('hex'), 'ffd8');
  assert.equal(nav.estado(2).fase, 'ocupado');
  await assert.rejects(nav.quadro(2), /não está aberta/);
  assert.throws(() => nav.entrar(2, 1, { usuario: 'x', senha: 'y' }), /Outra pessoa/);
  assert.equal((await nav.cancelar(1)).fase, 'cancelado');
  assert.equal(temporarias(), antes);
});

test('senha certa com código: a pessoa digita na página e o Direct liga sozinho, sem guardar a senha', { skip: pular }, async () => {
  nav.entrar(1, 1, { usuario: 'impera', senha: 'senha-certa' });
  await ate(['tela']);
  assert.equal(privado.estadoParaTela(1).ligado, false); // sem o código, nada liga
  await nav.acao(1, { tipo: 'clique', x: 100 / 420, y: 105 / 760 });
  await nav.acao(1, { tipo: 'texto', texto: '654321' });
  await nav.acao(1, { tipo: 'tecla', tecla: 'Enter' });
  await assert.rejects(nav.acao(1, { tipo: 'tecla', tecla: 'F12' }));
  const e = await ate(['pronto', 'erro']);
  assert.equal(e.fase, 'pronto', e.erro);
  assert.equal(privado.estadoParaTela(1).ligado, true);
  assert.match(falso.visto.cookieDoMotor, /mid=MID/);
  // O motor se apresenta como o mesmo navegador que abriu a sessão
  assert.doesNotMatch([...falso.visto.uas].join(), /Headless/);
  assert.ok([...falso.visto.uas].includes(falso.visto.uaDoMotor));
  assert.equal(falso.visto.uas.size, 1);
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    assert.doesNotMatch(JSON.stringify(all(`SELECT * FROM "${name}"`)), /senha-certa/, name);
  }
  assert.ok(get("SELECT 1 AS ok FROM ig_credenciais WHERE chave = 'login:1'"));
});
