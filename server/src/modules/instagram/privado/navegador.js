// Aba Instagram → Conectar: entrar com @ e senha, sem mexer em cookies.
//  - Abre a página de login VERDADEIRA do Instagram num navegador temporário dentro da VPS, preenche o que a pessoa digitou
//    e espera a sessão. Se o Instagram pedir código, captcha ou confirmação, a página aparece na aba e a pessoa resolve ali.
//  - Quando a sessão abre, passa os cookies para o motor do Direct (index.js), fecha o navegador e apaga a pasta dele.
//  - A senha fica só na memória, até ser digitada na página. Nunca vai para o banco, para os logs nem para a tela.
//  - Uma tentativa por vez e sem repetir sozinho: insistir é o que faz o Instagram travar a conta.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { emitir } from '../../../tempoReal.js';
import { ErroHttp } from '../../../util.js';
import { obterPerfil, registrar } from '../perfis.js';
import * as privado from './index.js';

const VERSOES = { 'puppeteer-core': '26.3.0', '@sparticuz/chromium': '158.0.1' };
const PRAZO_MS = Number(process.env.IG_NAVEGADOR_PRAZO_MS) || 10 * 60000;
const ESPERA_TELA_MS = Number(process.env.IG_NAVEGADOR_ESPERA_MS) || 9000; // sem sessão até aqui: mostra a página para a pessoa
const TELA = { width: 420, height: 760 };
const SITE = () => (process.env.IG_WEB_SITE || 'https://www.instagram.com').replace(/\/$/, ''); // os testes apontam para um site falso
const PASTA = () => path.join(privado.PASTA(), 'navegador');
const MARCA = () => path.join(PASTA(), 'instalado.json');
const TECLAS = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

// ------------------------------------------------------------------ instalação (uma vez, sem root)

const DO_SISTEMA = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'];
const chromeDoSistema = () => (process.env.IG_NAVEGADOR_BAIXADO ? null : DO_SISTEMA.find((c) => fs.existsSync(c)) || null);

function instalado() {
  try {
    const m = JSON.parse(fs.readFileSync(MARCA(), 'utf8'));
    return JSON.stringify(m.versoes) === JSON.stringify(VERSOES) && (chromeDoSistema() || fs.existsSync(path.join(PASTA(), 'chrome', 'chromium')));
  } catch { return false; }
}

async function instalar() {
  if (instalado()) return;
  const pasta = PASTA();
  fs.rmSync(pasta, { recursive: true, force: true });
  fs.mkdirSync(path.join(pasta, 'chrome'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(pasta, 'package.json'), '{"private":true}');
  const sistema = chromeDoSistema();
  if (!sistema && (process.platform !== 'linux' || process.arch !== 'x64')) throw new Error('Instale o Google Chrome neste computador para entrar por aqui');
  const npm = [path.join(path.dirname(process.execPath), 'npm')].find((c) => fs.existsSync(c)) || 'npm';
  const pacotes = Object.entries(VERSOES).filter(([n]) => !sistema || n === 'puppeteer-core').map(([n, v]) => `${n}@${v}`);
  await privado.rodar(npm, ['install', '--prefix', pasta, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', ...pacotes],
    { env: { PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ''}` } });
  if (!sistema) {
    // O pacote descompacta em TMPDIR: usa uma pasta nossa (nunca /tmp, que outros usuários da VPS podem escrever)
    const roteiro = path.join(pasta, 'extrair.mjs');
    fs.writeFileSync(roteiro, `import { inflate } from '@sparticuz/chromium';
for (const f of ['chromium.br', 'fonts.tar.br', 'al2023.tar.br']) await inflate(new URL('./node_modules/@sparticuz/chromium/bin/' + f, import.meta.url).pathname);\n`);
    await privado.rodar(process.execPath, [roteiro], { env: { TMPDIR: path.join(pasta, 'chrome') } });
    // O pacote espera as fontes em /tmp; aponta para a nossa pasta (sem nenhuma fonte, o navegador cai ao desenhar a página)
    fs.writeFileSync(path.join(pasta, 'chrome', 'fonts', 'fonts.conf'), `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>${path.join(pasta, 'chrome', 'fonts', 'fonts')}</dir><dir>/usr/share/fonts</dir><cachedir>${path.join(pasta, 'chrome', 'fonts-cache')}</cachedir></fontconfig>
`);
    fs.rmSync(path.join(pasta, 'node_modules', '@sparticuz'), { recursive: true, force: true });
  }
  fs.writeFileSync(MARCA(), JSON.stringify({ versoes: VERSOES }));
}

async function abrirNavegador(proxy) {
  const { default: puppeteer } = await import(pathToFileURL(path.join(PASTA(), 'node_modules', 'puppeteer-core', 'lib', 'puppeteer', 'puppeteer-core.js')).href)
    .catch(async () => {
      const { createRequire } = await import('node:module');
      return import(pathToFileURL(createRequire(path.join(PASTA(), 'package.json')).resolve('puppeteer-core')).href);
    });
  const sistema = chromeDoSistema();
  const chrome = path.join(PASTA(), 'chrome');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-ig-'));
  const opcoes = {
    executablePath: sistema || path.join(chrome, 'chromium'), headless: sistema ? true : 'shell', userDataDir: dados, defaultViewport: TELA,
    args: ['--no-sandbox', '--lang=pt-BR', '--disable-dev-shm-usage', '--no-first-run', '--disable-gpu', ...(proxy ? [`--proxy-server=${proxy.protocol}//${proxy.host}`] : [])],
  };
  const env = { ...process.env, LANG: 'pt_BR.UTF-8', ...(sistema ? {} : { FONTCONFIG_PATH: path.join(chrome, 'fonts') }) };
  let navegador;
  try {
    try {
      navegador = await puppeteer.launch({ ...opcoes, env });
    } catch (err) {
      if (sistema) throw err;
      // Servidor sem as bibliotecas do Chrome: usa as que vieram no pacote
      navegador = await puppeteer.launch({ ...opcoes, env: { ...env, LD_LIBRARY_PATH: path.join(chrome, 'al2023', 'lib') } });
    }
  } catch (err) {
    fs.rmSync(dados, { recursive: true, force: true });
    throw new Error(`O navegador não abriu na VPS: ${String(err.message).split('\n').slice(0, 3).join(' ').slice(0, 250)}`);
  }
  return { navegador, dados };
}

// ------------------------------------------------------------------ uma tentativa de login

let atual = null; // { id, userId, perfilId, fase, erro, navegador, pagina, dados, relogio }
const FINAIS = ['pronto', 'erro', 'cancelado'];

function mudar(s, fase, erro = null) {
  s.fase = fase;
  s.erro = erro;
  emitir('instagram', { login: true, entrada: true });
}

export function estado(userId) {
  if (!atual) return { fase: 'parado' };
  if (atual.userId !== userId) return { fase: FINAIS.includes(atual.fase) ? 'parado' : 'ocupado' };
  return { id: atual.id, fase: atual.fase, erro: atual.erro, perfil_id: atual.perfilId };
}

async function fechar(s) {
  clearTimeout(s.relogio);
  const { navegador, dados } = s;
  s.navegador = null;
  s.pagina = null;
  if (navegador) await navegador.close().catch(() => navegador.process()?.kill('SIGKILL'));
  if (dados) fs.rmSync(dados, { recursive: true, force: true, maxRetries: 3 });
}

const viva = (s) => atual === s && !FINAIS.includes(s.fase);
const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });
const permitido = (url) => {
  try {
    const u = new URL(url);
    if (u.origin === new URL(SITE()).origin) return true;
    return u.protocol === 'https:' && /(^|\.)(instagram|facebook|fbsbx)\.com$/.test(u.hostname);
  } catch { return false; }
};

/** Começa. A senha é usada uma vez e esquecida; o andamento sai em estado() */
export function entrar(userId, perfilId, { usuario, senha } = {}) {
  const perfil = obterPerfil(perfilId);
  if (!perfil.ativo) throw new ErroHttp(409, 'Conecte o perfil pela Meta primeiro (as estatísticas continuam por lá)');
  const conta = String(usuario || perfil.username || '').trim().replace(/^@/, '');
  const segredo = String(senha || '');
  if (!conta || !segredo) throw new ErroHttp(400, 'Digite o @ e a senha do Instagram');
  if (conta.length > 200 || segredo.length > 300) throw new ErroHttp(400, 'Usuário ou senha longos demais');
  if (atual && !FINAIS.includes(atual.fase)) throw new ErroHttp(409, atual.userId === userId ? 'Já tem um login em andamento' : 'Outra pessoa está conectando um Instagram agora. Tente em alguns minutos.');
  const s = { id: crypto.randomUUID(), userId, perfilId: perfil.id, fase: 'preparando', erro: null };
  atual = s;
  conduzir(s, perfil, conta, segredo).catch(async (err) => {
    if (viva(s)) {
      const texto = err instanceof ErroHttp ? err.message : String(err.message || err).slice(0, 300);
      registrar(perfil.id, 'erro', `Login do Instagram pela aba Conectar: ${texto}`);
      mudar(s, 'erro', texto);
    }
    await fechar(s);
  });
  return estado(userId);
}

async function conduzir(s, perfil, conta, segredo) {
  await privado.garantirInstalado();
  await instalar();
  if (!viva(s)) return;
  mudar(s, 'abrindo');
  const proxyTexto = privado.proxyDoPerfil(perfil.id);
  const proxy = proxyTexto ? new URL(proxyTexto) : null;
  Object.assign(s, await abrirNavegador(proxy));
  if (!viva(s)) { await fechar(s); return; }
  s.relogio = setTimeout(() => {
    if (!viva(s)) return;
    mudar(s, 'erro', 'O login passou do tempo (10 minutos). Comece de novo.');
    fechar(s);
  }, PRAZO_MS);
  const [pagina] = await s.navegador.pages();
  s.pagina = pagina;
  const ua = (await s.navegador.userAgent()).replace('HeadlessChrome', 'Chrome').replace(/(Chrome\/\d+)[\d.]*/, '$1.0.0.0');
  await pagina.setUserAgent({ userAgent: ua });
  await pagina.setExtraHTTPHeaders({ 'accept-language': 'pt-BR,pt;q=0.9,en;q=0.8' });
  if (proxy?.username) await pagina.authenticate({ username: decodeURIComponent(proxy.username), password: decodeURIComponent(proxy.password) });
  // Só abre Instagram e Facebook; janelas novas são fechadas
  await pagina.setRequestInterception(true);
  pagina.on('request', (r) => {
    const barrar = r.isNavigationRequest() && r.frame() === pagina.mainFrame() && !permitido(r.url());
    (barrar ? r.abort() : r.continue()).catch(() => {});
  });
  pagina.on('popup', (p) => { p?.close().catch(() => {}); });

  await pagina.goto(`${SITE()}/accounts/login/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (!viva(s)) return;
  mudar(s, 'entrando');
  const preencheu = await preencher(pagina, conta, segredo);
  segredo = null; // eslint-disable-line no-param-reassign
  const enviadoEm = Date.now();
  if (!preencheu) mudar(s, 'tela');

  while (viva(s)) {
    if (!s.navegador?.connected) throw new Error('O navegador da VPS fechou sozinho (pode ser falta de memória). Tente de novo.');
    const cookies = await cookiesDaSessao(s);
    if (cookies) {
      mudar(s, 'conectando');
      await privado.conectar(perfil.id, { sessionid: cookies, ua });
      await fechar(s);
      mudar(s, 'pronto');
      return;
    }
    if (s.fase === 'entrando' && Date.now() - enviadoEm > ESPERA_TELA_MS) mudar(s, 'tela');
    await esperar(700);
  }
}

async function preencher(pagina, conta, segredo) {
  try {
    const campoSenha = await pagina.waitForSelector('input[type="password"]', { visible: true, timeout: 20000 });
    // Aviso de cookies (IP da Europa): recusa os opcionais; se não achar o botão, segue
    await pagina.evaluate(() => {
      const b = [...document.querySelectorAll('button, [role="button"]')].find((x) => /^(recusar cookies opcionais|decline optional cookies|optionale cookies ablehnen)$/i.test(x.textContent.trim()));
      b?.click();
    });
    await esperar(600);
    const campoConta = await pagina.$('input[name="username"], input[name="email"], input[autocomplete~="username"]');
    if (!campoConta) return false;
    await campoConta.click({ clickCount: 3 });
    await campoConta.type(conta, { delay: 40 });
    await campoSenha.click();
    await campoSenha.type(segredo, { delay: 40 });
    await pagina.keyboard.press('Enter');
    return true;
  } catch { return false; } // página diferente da esperada: a pessoa termina pela tela
}

async function cookiesDaSessao(s) {
  if (!s.pagina) return null;
  const caminho = (() => { try { return new URL(s.pagina.url()).pathname; } catch { return ''; } })();
  if (/\/(challenge|auth_platform|checkpoint|two_factor|two_step_verification|consent|suspended)\b/.test(caminho)) return null;
  const lista = (await s.navegador.cookies().catch(() => [])).filter((c) => /(^|\.)instagram\.com$/.test(c.domain) || c.domain === new URL(SITE()).hostname);
  if (!lista.some((c) => c.name === 'sessionid' && c.value)) return null;
  return lista.map((c) => `${c.name}=${c.value}`).join('; ');
}

// ------------------------------------------------------------------ a página na aba do CRM

function daPessoa(userId) {
  if (!atual || atual.userId !== userId || atual.fase !== 'tela' || !atual.pagina) throw new ErroHttp(409, 'A página do Instagram não está aberta');
  return atual;
}

export async function quadro(userId) {
  const s = daPessoa(userId);
  // Um retrato por vez, mesmo com duas abas do CRM abertas
  s.retrato ||= s.pagina.screenshot({ type: 'jpeg', quality: 70 }).finally(() => { s.retrato = null; });
  try { return Buffer.from(await s.retrato); } catch { throw new ErroHttp(409, 'A página está carregando'); }
}

export async function acao(userId, { tipo, x, y, texto, tecla, dy } = {}) {
  const { pagina } = daPessoa(userId);
  if (tipo === 'clique') {
    const [px, py] = [Number(x), Number(y)];
    if (!(px >= 0 && px <= 1 && py >= 0 && py <= 1)) throw new ErroHttp(400, 'Clique fora da página');
    await pagina.mouse.click(px * TELA.width, py * TELA.height);
  } else if (tipo === 'texto') {
    const t = String(texto || '').slice(0, 300);
    if (t) await pagina.keyboard.sendCharacter(t);
  } else if (tipo === 'tecla') {
    if (!TECLAS.has(tecla)) throw new ErroHttp(400, 'Tecla não aceita');
    await pagina.keyboard.press(tecla);
  } else if (tipo === 'rolar') {
    await pagina.mouse.wheel({ deltaY: Math.max(-800, Math.min(800, Number(dy) || 0)) });
  } else throw new ErroHttp(400, 'Ação desconhecida');
}

export async function cancelar(userId) {
  const s = atual;
  if (s && s.userId === userId && viva(s)) {
    mudar(s, 'cancelado');
    await fechar(s);
  }
  return estado(userId);
}

/** CRM desligando */
export async function parar() {
  if (atual && viva(atual)) atual.fase = 'cancelado';
  if (atual) await fechar(atual);
}
