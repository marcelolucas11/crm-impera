// Sessão do Instagram: é por aqui que o Direct chega e sai. O CRM usa o instagram.com como o navegador, com a sessão que a
// pessoa abriu na aba Instagram → Conectar (navegador.js), direto da VPS e sem serviço de fora.
//  - Motor em Python (motor.py, biblioteca curl_cffi, que conversa com o site como o Chrome), num processo separado.
//    Instala-se sozinho numa pasta própria (dados/instagram-login) que as atualizações do CRM não apagam.
//  - Conectar cria o perfil (ou reativa o que já existia com o mesmo @). O histórico entra aos poucos (historico.js).
//  - Busca a caixa de entrada a cada ~45 s (com variação, para parecer gente), a Geral e as Solicitações a cada ~3 min e as
//    Ocultas a cada ~15 min.
//  - Proteções: para tudo (sem insistir) quando o Instagram pede verificação ou derruba a sessão; espera 30–60 min quando
//    avisa de limite; os cookies ficam só no banco do CRM.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../../../config.js';
import { get, run, agora } from '../../../db.js';
import { ambienteParaGravar, perfilNoContexto, recarregarAmbientes } from '../../../ambiente.js';
import { lerEstado, salvarEstado } from '../../../estado.js';
import { avisarGancho } from '../../../ganchos.js';
import { emitir } from '../../../tempoReal.js';
import { ErroHttp } from '../../../util.js';
import {
  obterPerfil, atualizarPerfil, configDoPerfil, registrar, lerCredencial, salvarCredencial, apagarCredencial, perfisAtivos,
} from '../perfis.js';
import { lerConfig, PASTA as PASTA_IG } from '../config.js';
import { baixarArquivo } from '../graph.js';
import { registrarMensagem, garantirConversa, reconhecerPeloArroba } from '../direct.js';
import { passoDoHistorico, situacaoDoHistorico, lerPagina } from './historico.js';

const MOTOR_PY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'motor.py');
const BIBLIOTECA = 'curl_cffi';
export const VERSAO_BIBLIOTECA = '0.17.1';
export const PASTA = () => process.env.IG_LOGIN_DIR || path.join(path.dirname(config.dbFile), 'instagram-login');
const VENV = () => path.join(PASTA(), 'venv');
const PYTHON = () => path.join(VENV(), process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const SESSOES = () => path.join(PASTA(), 'sessoes');
const MARCA = () => path.join(PASTA(), 'instalado.json');

// Pastas além da principal: de quanto em quanto tempo olhar cada uma (se falhar, espera 30 min)
const INTERVALO_PASTA_MS = { geral: 3 * 60000, solicitacoes: 3 * 60000, ocultas: 15 * 60000 };
const PASTA_FALHOU_MS = 30 * 60000;
const AO_VIVO_MS = 15 * 60000;
const ESPERA_LIMITE_MIN = { limite: 30, bloqueio: 60 };
const REINSTALAR_MS = 30 * 60000;

const chaveCred = (perfilId) => `login:${perfilId}`;
const chaveEstado = (perfilId) => `instagram_login_${perfilId}`;

/** tipo: login | desafio | suspensa | bloqueio | limite | rede | formato | recusada | dados | nao_existe | instalacao | motor | outro */
export class ErroMotor extends Error {
  constructor(mensagem, tipo = 'outro') {
    super(mensagem);
    this.tipo = tipo;
  }
}

let falso = null;
/** Testes: troca o motor Python por fn(cmd, dados) => resposta (ou lança ErroMotor) */
export function definirMotorFalso(fn) { falso = fn; }

// ------------------------------------------------------------------ instalação (Python + curl_cffi numa pasta própria)

function instalado() {
  if (falso) return true;
  try {
    const m = JSON.parse(fs.readFileSync(MARCA(), 'utf8'));
    return m.biblioteca === BIBLIOTECA && m.versao === VERSAO_BIBLIOTECA && fs.existsSync(PYTHON());
  } catch { return false; }
}

export function rodar(cmd, args, { env = {}, tempoMs = 15 * 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    const guardar = (d) => { saida = (saida + d.toString()).slice(-4000); };
    proc.stdout.on('data', guardar);
    proc.stderr.on('data', guardar);
    const relogio = setTimeout(() => proc.kill('SIGKILL'), tempoMs);
    proc.on('error', (err) => { clearTimeout(relogio); reject(new Error(`${cmd}: ${err.message}`)); });
    proc.on('close', (code) => {
      clearTimeout(relogio);
      if (code === 0) resolve(saida);
      else reject(new Error(`${path.basename(cmd)} ${args.slice(0, 3).join(' ')} terminou com erro ${code}: ${saida.trim().split('\n').slice(-3).join(' ')}`));
    });
  });
}

async function instalar() {
  // Começa do zero: uma versão anterior (ou outra biblioteca) não deixa sobra no disco
  fs.rmSync(VENV(), { recursive: true, force: true });
  fs.mkdirSync(PASTA(), { recursive: true });
  const pacote = `${BIBLIOTECA}==${VERSAO_BIBLIOTECA}`;
  const tentativas = [];
  // 1) Python da própria VPS (python3 -m venv)
  try {
    await rodar('python3', ['-m', 'venv', VENV()], { tempoMs: 5 * 60000 });
    await rodar(PYTHON(), ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', pacote]);
  } catch (err) {
    tentativas.push(err.message);
    fs.rmSync(VENV(), { recursive: true, force: true });
    // 2) Sem python3-venv (comum no Ubuntu sem root): uv, que baixa um Python próprio para dentro da pasta
    const pastaUv = path.join(PASTA(), 'uv');
    const uv = path.join(pastaUv, 'uv');
    const env = { UV_PYTHON_INSTALL_DIR: path.join(PASTA(), 'python'), UV_CACHE_DIR: path.join(PASTA(), 'cache'), UV_NO_MODIFY_PATH: '1', UV_INSTALL_DIR: pastaUv };
    try {
      if (!fs.existsSync(uv)) await rodar('sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], { env, tempoMs: 5 * 60000 });
      await rodar(uv, ['venv', '--python', '3.12', VENV()], { env });
      await rodar(uv, ['pip', 'install', '--python', PYTHON(), pacote], { env });
    } catch (err2) {
      tentativas.push(err2.message);
      throw new Error(`Não consegui instalar o motor do Instagram. ${tentativas.join(' | ')}`.slice(0, 900));
    }
  }
  const versao = (await rodar(PYTHON(), ['-c', 'from curl_cffi import requests; import curl_cffi; print(curl_cffi.__version__)'], { tempoMs: 120000 })).trim();
  fs.writeFileSync(MARCA(), JSON.stringify({ biblioteca: BIBLIOTECA, versao }));
  registrar(null, 'conexao', `Motor do Instagram instalado (${BIBLIOTECA} ${versao})`);
}

let instalando = null;
/** Instala se faltar (uma instalação por vez) e espera terminar */
export function garantirInstalado() {
  if (instalado()) return Promise.resolve();
  instalando ||= instalar().finally(() => { instalando = null; });
  return instalando;
}

// ------------------------------------------------------------------ processo Python

let proc = null;
let pronto = null;
let stderr = '';
const pendentes = new Map();
let seq = 0;

function iniciarMotor() {
  if (pronto) return pronto;
  if (!instalado()) return Promise.reject(new ErroMotor('O motor do Instagram ainda está sendo instalado. Tente de novo em alguns minutos.', 'instalacao'));
  fs.mkdirSync(SESSOES(), { recursive: true, mode: 0o700 });
  pronto = new Promise((resolve, reject) => {
    const p = spawn(PYTHON(), ['-u', MOTOR_PY], {
      env: { ...process.env, IG_SESSOES: SESSOES(), PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    proc = p;
    stderr = '';
    const espera = setTimeout(() => reject(new ErroMotor('O motor não ligou a tempo', 'motor')), 60000);
    readline.createInterface({ input: p.stdout }).on('line', (linha) => {
      let msg;
      try { msg = JSON.parse(linha); } catch { return; }
      if (msg.evento === 'pronto') { clearTimeout(espera); resolve(); return; }
      if (msg.evento === 'falha') { clearTimeout(espera); reject(new ErroMotor(msg.erro, 'instalacao')); return; }
      const pedido = pendentes.get(msg.id);
      if (!pedido) return;
      pendentes.delete(msg.id);
      clearTimeout(pedido.relogio);
      if (msg.ok) pedido.resolve(msg);
      else pedido.reject(new ErroMotor(msg.erro || 'Erro no motor', msg.tipo || 'outro'));
    });
    p.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-3000); });
    p.on('error', (err) => { clearTimeout(espera); reject(new ErroMotor(`Não consegui ligar o motor: ${err.message}`, 'instalacao')); });
    p.on('exit', (code) => {
      clearTimeout(espera);
      if (proc === p) { proc = null; pronto = null; }
      for (const [id, pedido] of pendentes) {
        clearTimeout(pedido.relogio);
        pedido.reject(new ErroMotor(`O motor parou (código ${code}). ${stderr.trim().split('\n').slice(-2).join(' ')}`.trim(), 'motor'));
        pendentes.delete(id);
      }
    });
  });
  pronto.catch(() => pararMotor());
  return pronto;
}

export function pararMotor() {
  if (proc) proc.kill();
  proc = null;
  pronto = null;
}

/** Um pedido ao motor (um por vez no Python; aqui só fica na fila) */
export async function pedir(cmd, dados = {}, { tempoMs = 150000 } = {}) {
  if (falso) return falso(cmd, dados);
  await iniciarMotor();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const relogio = setTimeout(() => {
      pendentes.delete(id);
      reject(new ErroMotor('O Instagram demorou demais para responder', 'rede'));
    }, tempoMs);
    pendentes.set(id, { resolve, reject, relogio });
    proc.stdin.write(`${JSON.stringify({ id, cmd, ...dados })}\n`);
  });
}

// ------------------------------------------------------------------ sessão e situação de cada perfil

/** { sessionid, cookies, ua } guardados ao conectar (ou null) */
function lerSessao(perfilId) {
  try { return JSON.parse(lerCredencial(chaveCred(perfilId))?.token); } catch { return null; }
}

export function sessaoDoPerfil(perfilId) {
  const s = lerSessao(perfilId);
  if (!s?.sessionid) throw new ErroMotor('Perfil sem sessão guardada', 'login');
  return { sessionid: s.sessionid, cookies: s.cookies || null, ua: s.ua || null };
}

const estadoDoPerfil = (perfilId) => lerEstado(chaveEstado(perfilId)) || {};
const salvarEstadoPerfil = (perfilId, dados) => salvarEstado(chaveEstado(perfilId), dados);

/** Sessão caída ou em pausa pedida pelo Instagram: nada de pedidos agora */
export function foraDoAr(perfilId, agoraIso = agora()) {
  const e = estadoDoPerfil(perfilId);
  return Boolean(e.parado || (e.pausado_ate && e.pausado_ate > agoraIso));
}

/** Situação para a tela (nunca mostra os cookies) */
export function situacao(perfilId) {
  const e = estadoDoPerfil(perfilId);
  return {
    conectado: Boolean(lerCredencial(chaveCred(perfilId))), parado: Boolean(e.parado), erro: e.erro || null, ultima_busca_em: e.ultima_busca_em || null, historico_em: e.historico_em || null,
    pausado_ate: e.pausado_ate && e.pausado_ate > agora() ? e.pausado_ate : null,
    pastas_falhando: Object.keys(INTERVALO_PASTA_MS).filter((p) => e[`${p}_erro`]), historico: situacaoDoHistorico(perfilId),
  };
}

/** Texto amigável para cada tipo de erro do motor */
function explicar(err) {
  const base = String(err?.message || err || '').slice(0, 200);
  return ({
    login: 'O Instagram encerrou a sessão. Entre de novo em Instagram → Conectar.',
    desafio: 'O Instagram pediu verificação de segurança. Abra o app do perfil, confirme que foi você e entre de novo em Instagram → Conectar.',
    suspensa: 'O Instagram suspendeu ou restringiu a conta. Resolva pelo app antes de entrar de novo.',
    bloqueio: 'O Instagram bloqueou ações por um tempo ("tente mais tarde"). O CRM espera 1 hora antes de tentar de novo.',
    limite: 'O Instagram pediu para ir mais devagar. O CRM espera 30 minutos antes de tentar de novo.',
    formato: 'O Instagram respondeu de um jeito que o CRM não reconheceu (o site pode ter mudado). O CRM tenta de novo na próxima busca.',
    recusada: `O Instagram recusou o pedido. ${base}`.trim(),
    rede: 'Sem resposta do Instagram agora (rede). O CRM tenta de novo na próxima busca.',
    nao_existe: 'Não encontrado no Instagram.',
  })[err?.tipo] || base || 'Erro no motor do Instagram';
}

/** Trata um erro de busca ou envio: para, pausa ou só anota (devolve a mensagem amigável) */
export function tratarErro(perfilId, err, onde) {
  const texto = explicar(err);
  const dados = { erro: texto };
  if (['login', 'desafio', 'suspensa'].includes(err.tipo)) dados.parado = true;
  if (ESPERA_LIMITE_MIN[err.tipo]) dados.pausado_ate = new Date(Date.now() + ESPERA_LIMITE_MIN[err.tipo] * 60000).toISOString();
  // O mesmo erro repetido entra uma vez só no registro
  if (dados.parado || dados.pausado_ate || estadoDoPerfil(perfilId).erro !== texto) {
    registrar(perfilId, 'erro', `Direct (${onde}): ${texto}${err.tipo === 'outro' ? ` [${String(err.message || '').slice(0, 150)}]` : ''}`);
  }
  salvarEstadoPerfil(perfilId, dados);
  emitir('instagram', { perfil: perfilId, login: true });
  return texto;
}

// ------------------------------------------------------------------ conectar / desconectar

// Cookies do site que acompanham o sessionid (o resto é ignorado)
const COOKIES_UTEIS = ['csrftoken', 'mid', 'ig_did', 'datr', 'rur', 'ig_nrcb'];

/** Linha "cookie:" do navegador (ou só o sessionid) → { sessionid, cookies } */
export function lerCookies(linha) {
  const texto = String(linha || '').trim();
  const valor = (nome) => texto.match(new RegExp(`(?:^|[;\\s'"])${nome}=("[^"]*"|[^;\\s'"]+)`))?.[1];
  const sessionid = (valor('sessionid') || texto.replace(/^["']|["';]+$/g, '')).replace(/:/g, '%3A');
  if (!/^\d{5,}%3A[\w%-]{10,}$/.test(sessionid)) throw new ErroHttp(400, 'Não achei a sessão do Instagram nesse texto (falta o cookie "sessionid").');
  return { sessionid, cookies: Object.fromEntries(COOKIES_UTEIS.map((n) => [n, valor(n)]).filter(([, v]) => v)) };
}

/** Perfil do CRM para esta conta: o que já existia (mesma conta ou mesmo @), com tudo que foi guardado, ou um novo */
function perfilDaConta({ pk, username, nome }) {
  const existente = get(
    `SELECT id FROM ig_perfis WHERE json_extract(config, '$.pk') = ? OR lower(username) = lower(?)
      ORDER BY json_extract(config, '$.pk') = ? DESC LIMIT 1`,
    [pk, username, pk]
  );
  if (existente) {
    if (!perfilNoContexto(existente.id)) throw new ErroHttp(409, `O @${username} já está no CRM, em outro ambiente. Troque de ambiente ou peça a liberação em Configurações → Administração.`);
    return obterPerfil(existente.id);
  }
  // ig_id é o número da conta na API da Meta: só se descobre ao ligar as estatísticas (meta.js); até lá, um provisório
  const id = Number(run('INSERT INTO ig_perfis (ig_id, username, nome, ambiente_id) VALUES (?, ?, ?, ?)', [`web:${pk}`, username, nome || null, ambienteParaGravar()]).lastInsertRowid);
  recarregarAmbientes();
  return obterPerfil(id);
}

/** Liga o Direct com a sessão de uma conta já aberta. Devolve o id do perfil. */
export async function conectar({ cookies: linha, ua = null }) {
  const sessao = { ...lerCookies(linha), ua };
  await garantirInstalado();
  let conta;
  try {
    conta = await pedir('entrar', sessao);
  } catch (err) {
    if (err instanceof ErroMotor) throw new ErroHttp(422, explicar(err));
    throw err;
  }
  const perfil = perfilDaConta(conta);
  salvarCredencial(chaveCred(perfil.id), JSON.stringify(sessao), conta.username);
  atualizarPerfil(perfil.id, { ativo: 1, username: conta.username, nome: conta.nome || perfil.nome, config: JSON.stringify({ ...configDoPerfil(perfil), pk: conta.pk }) });
  salvarEstadoPerfil(perfil.id, {
    parado: false, erro: null, pausado_ate: null, proxima_em: null,
    ...Object.fromEntries(Object.keys(INTERVALO_PASTA_MS).flatMap((p) => [[`${p}_em`, null], [`${p}_erro`, null]])),
    // Estava desconectado: o que chegou nesse meio tempo entra como histórico (sem a Alice responder nem contar como não lido)
    ...(perfil.ativo ? {} : { historico_em: null }),
  });
  if (conta.foto) {
    baixarArquivo(conta.foto, path.join(PASTA_IG(), 'perfis', `perfil-${perfil.id}`), { maxBytes: 5 * 1024 * 1024 })
      .then((r) => atualizarPerfil(perfil.id, { foto_local: path.relative(config.filesDir, r.caminho) }))
      .catch(() => { /* fica sem a foto */ });
  }
  registrar(perfil.id, 'conexao', `@${conta.username} conectado`);
  emitir('instagram', { perfis: true, login: true });
  buscarAgora(perfil.id);
  avisarGancho('instagram:conectado', { perfilId: perfil.id });
  return perfil.id;
}

/** Desconecta: apaga a sessão e o acesso às estatísticas deste perfil. Nada do que foi guardado é apagado. */
export async function desconectar(perfilId) {
  const perfil = obterPerfil(perfilId);
  const sessao = lerSessao(perfil.id);
  if (sessao?.sessionid && instalado()) await pedir('sair', { sessionid: sessao.sessionid }).catch(() => {});
  apagarCredencial(chaveCred(perfil.id));
  if (perfil.page_id) apagarCredencial(`pagina:${perfil.page_id}`);
  atualizarPerfil(perfil.id, { ativo: 0, alice_ativa: 0 });
  salvarEstadoPerfil(perfil.id, { parado: false, erro: null, pausado_ate: null });
  registrar(perfil.id, 'conexao', `@${perfil.username} desconectado (os dados continuam guardados)`);
  emitir('instagram', { perfis: true, login: true });
}

// ------------------------------------------------------------------ pessoas

const isoDeMicro = (us) => (us ? new Date(Math.floor(Number(us) / 1000)).toISOString() : null);

/**
 * Identificador da pessoa nas conversas do CRM. Quem já estava no CRM com o mesmo @ continua na mesma conversa;
 * quem é novo recebe "p<pk>" (o pk é o número da pessoa no Instagram).
 */
function igsidDaPessoa(perfil, u) {
  const pk = String(u.pk);
  const porPk = get('SELECT igsid FROM ig_contatos WHERE perfil_id = ? AND pk = ?', [perfil.id, pk]);
  if (porPk) return porPk.igsid;
  if (u.username) {
    const porUsuario = get('SELECT igsid FROM ig_contatos WHERE perfil_id = ? AND lower(username) = lower(?) AND pk IS NULL ORDER BY atualizado_em DESC LIMIT 1', [perfil.id, u.username]);
    if (porUsuario) {
      run('UPDATE ig_contatos SET pk = ? WHERE perfil_id = ? AND igsid = ?', [pk, perfil.id, porUsuario.igsid]);
      return porUsuario.igsid;
    }
  }
  const igsid = `p${pk}`;
  run('INSERT INTO ig_contatos (perfil_id, igsid, pk) VALUES (?, ?, ?) ON CONFLICT(perfil_id, igsid) DO UPDATE SET pk = excluded.pk', [perfil.id, igsid, pk]);
  return igsid;
}

async function atualizarContato(perfil, igsid, u, { foto = true } = {}) {
  run(
    'UPDATE ig_contatos SET username = COALESCE(?, username), nome = COALESCE(?, nome), verificado = ?, foto_url = COALESCE(?, foto_url), atualizado_em = ? WHERE perfil_id = ? AND igsid = ?',
    [u.username || null, u.nome || null, u.verificado ? 1 : 0, u.foto || null, agora(), perfil.id, igsid]
  );
  if (!u.foto || !foto) return;
  try {
    const r = await baixarArquivo(u.foto, path.join(PASTA_IG(), 'contatos', String(perfil.id), igsid.replace(/\W/g, '')), { maxBytes: 3 * 1024 * 1024 });
    run('UPDATE ig_contatos SET foto_local = ? WHERE perfil_id = ? AND igsid = ?', [path.relative(config.filesDir, r.caminho), perfil.id, igsid]);
    emitir('instagram', { contato: igsid });
  } catch { /* sem foto */ }
}

/** Conversa com uma pessoa pelo @ (mesmo que ela nunca tenha escrito). Devolve o id da conversa. */
export async function conversaCom(perfilId, username) {
  const perfil = obterPerfil(perfilId);
  let pessoa;
  try {
    pessoa = await pedir('pessoa', { ...sessaoDoPerfil(perfil.id), username });
  } catch (err) {
    if (err instanceof ErroMotor) throw new ErroHttp(422, tratarErro(perfil.id, err, 'busca da pessoa'));
    throw err;
  }
  const igsid = igsidDaPessoa(perfil, pessoa);
  await atualizarContato(perfil, igsid, pessoa);
  return garantirConversa(perfil.id, igsid).id;
}

// ------------------------------------------------------------------ busca

/** Mensagem do motor → dados de direct.registrarMensagem */
function dadosDoItem(item, igsid) {
  const anexos = (item.anexos || []).map((a) => {
    // Post, reel e link do instagram.com viram "compartilhamento" (a tela mostra o link para abrir)
    if (['post', 'reel', 'compartilhamento'].includes(a.tipo)) return { tipo: 'compartilhamento', url: a.url || null, previa: a.previa || null, nome: a.nome || null };
    return { tipo: a.tipo, url: a.url || null, mime: a.mime || null, nome: a.nome || null };
  }).filter((a) => a.url || a.tipo !== 'compartilhamento');
  let story = null;
  if (item.story?.tipo === 'compartilhado') {
    if (item.story.url) anexos.push({ tipo: 'imagem', url: item.story.url, nome: 'Story compartilhado' });
  } else if (item.story) story = { tipo: item.story.tipo === 'mencao' ? 'mencao' : 'resposta', url: item.story.url || null };
  return {
    igsid, mid: String(item.mid), deMim: Boolean(item.de_mim), timestamp: isoDeMicro(item.timestamp_us) || agora(),
    texto: item.texto || null, anexos, story, respostaMid: item.resposta_mid || null,
    naoSuportada: Boolean(item.nao_suportada) && !item.texto && !anexos.length, incompleta: Boolean(item.incompleta),
  };
}

function atualizarReacoes(item, meuPk) {
  if (!item.reacoes?.length) return;
  const alvo = get('SELECT id, conversa_id, reacoes FROM ig_mensagens WHERE mid = ?', [String(item.mid)]);
  if (!alvo) return;
  const reacoes = {};
  for (const r of item.reacoes) reacoes[String(r.de) === String(meuPk) ? 'eu' : 'contato'] = r.emoji || '❤️';
  const json = JSON.stringify(reacoes);
  if (json !== alvo.reacoes) {
    run('UPDATE ig_mensagens SET reacoes = ? WHERE id = ?', [json, alvo.id]);
    emitir('instagram', { conversa: alvo.conversa_id });
  }
}

/** Geral, solicitações e ocultas, quando chega a hora de cada uma. Se uma falhar, as outras continuam e a tela avisa. */
async function buscarPasta(perfil, sessao, est, pasta) {
  const em = est[`${pasta}_em`];
  const espera = est[`${pasta}_erro`] ? PASTA_FALHOU_MS : INTERVALO_PASTA_MS[pasta];
  if (em && Date.now() - new Date(em).getTime() < espera) return null;
  try {
    const r = await pedir('inbox', { ...sessao, pasta });
    salvarEstadoPerfil(perfil.id, { [`${pasta}_em`]: agora(), [`${pasta}_erro`]: null });
    return r;
  } catch (err) {
    if (!(err instanceof ErroMotor) || !['recusada', 'formato', 'rede', 'outro'].includes(err.tipo)) throw err;
    const erro = String(err.message).slice(0, 300);
    if (!est[`${pasta}_erro`]) registrar(perfil.id, 'erro', `Direct (pasta ${pasta}): ${erro}`);
    salvarEstadoPerfil(perfil.id, { [`${pasta}_em`]: agora(), [`${pasta}_erro`]: erro });
    return null;
  }
}

/** Quem saiu da pasta Geral no app (e não está mais entre as recentes dela) volta para a principal */
function devolverParaPrincipal(perfil, { threads = [], cursor }) {
  const corte = cursor ? isoDeMicro(Math.min(...threads.map((t) => Number(t.ultima_us) || 0))) || '' : '';
  const ids = threads.map((t) => t.thread_id);
  run(`UPDATE ig_conversas SET pasta = 'principal' WHERE perfil_id = ? AND pasta = 'geral' AND ultima_em > ? AND thread_id NOT IN (${ids.map(() => '?').join(',') || "''"})`, [perfil.id, corte, ...ids]);
}

/**
 * Junta as listas das pastas numa só, cada conversa com a sua pasta: a que o Instagram escreveu nela ou a da lista em que veio.
 * A Geral aparece também na caixa principal; por isso as outras listas valem mais que ela.
 */
function juntarPastas(listas) {
  const porId = new Map();
  for (const { pasta, threads } of listas) {
    for (const t of threads || []) {
      const antes = porId.get(t.thread_id);
      porId.set(t.thread_id, { ...(antes || t), pasta: t.pasta || (pasta !== 'principal' ? pasta : antes?.pasta) || null });
    }
  }
  return [...porId.values()];
}

/**
 * Conversa de uma linha da caixa, com a pessoa (nome, @ e foto) e a pasta em dia. null = grupo ou linha sem a outra pessoa.
 * Usada pela busca e pelo histórico.
 */
export async function abrirConversaDaCaixa(perfil, t, meuPk) {
  if (t.grupo) return null; // grupos ficam só no app
  const pessoa = (t.usuarios || [])[0];
  if (!pessoa?.pk || String(pessoa.pk) === String(meuPk)) return null;
  const igsid = igsidDaPessoa(perfil, pessoa);
  const conversa = garantirConversa(perfil.id, igsid);
  // Sem pasta escrita na caixa principal: quem está na Geral continua nela até a lista da Geral dizer o contrário
  const pasta = t.pasta || (conversa.pasta === 'geral' ? 'geral' : 'principal');
  if (conversa.thread_id !== t.thread_id || conversa.pasta !== pasta) run('UPDATE ig_conversas SET thread_id = ?, pasta = ? WHERE id = ?', [t.thread_id, pasta, conversa.id]);
  // Nome, @ e foto: na primeira vez, quando o @ muda ou a cada 3 dias (o link da foto muda a cada busca)
  const contato = get('SELECT atualizado_em, username FROM ig_contatos WHERE perfil_id = ? AND igsid = ?', [perfil.id, igsid]);
  const velho = !contato?.atualizado_em || Date.now() - new Date(contato.atualizado_em).getTime() > 3 * 86400000;
  if (velho || (pessoa.username && contato.username !== pessoa.username)) await atualizarContato(perfil, igsid, pessoa, { foto: velho });
  return { ...conversa, thread_id: t.thread_id, pasta };
}

/** Grava as mensagens de uma conversa, da mais antiga para a mais nova. Devolve quantas são novas. */
export function gravarMensagens(perfil, conversa, itens, meuPk, { historico = false } = {}) {
  let novas = 0;
  for (const item of [...itens].sort((a, b) => Number(a.timestamp_us) - Number(b.timestamp_us))) {
    const dados = dadosDoItem(item, conversa.igsid);
    const aoVivo = !historico && Date.now() - new Date(dados.timestamp).getTime() < AO_VIVO_MS;
    if (registrarMensagem(perfil, dados, { aoVivo, historico }).nova) novas++;
    else atualizarReacoes(item, meuPk);
  }
  return novas;
}

/** Só esta conversa ou pasta não abriu; os outros erros (sessão, limite, rede) valem para o perfil inteiro */
export const naoAbriu = (err) => err instanceof ErroMotor && ['recusada', 'formato', 'dados', 'nao_existe', 'outro'].includes(err.tipo);

/**
 * Mensagens novas de uma conversa, inteiras. A caixa traz só as últimas (até 5) e, delas, foto, áudio e post vêm só como aviso:
 * nesses casos, ou quando a conversa ainda não foi importada, busca a conversa aberta.
 */
async function mensagensNovas(perfil, sessao, conversa, t) {
  const itens = t.itens || [];
  const novos = itens.filter((i) => !get('SELECT 1 AS ok FROM ig_mensagens WHERE mid = ?', [String(i.mid)]));
  if (!novos.length) return itens;
  const podeFaltar = novos.length === itens.length;
  if (conversa.historico_em && !podeFaltar && !novos.some((i) => i.incompleta)) return itens;
  try {
    const r = await pedir('mensagens', { ...sessao, thread_id: t.thread_id });
    if (!r.itens?.length) return itens;
    // A conversa coube inteira numa página: não há histórico para buscar depois
    if (!conversa.historico_em && !r.cursor) run('UPDATE ig_conversas SET historico_em = ? WHERE id = ?', [agora(), conversa.id]);
    return r.itens;
  } catch (err) {
    if (!naoAbriu(err)) throw err;
    run('UPDATE ig_conversas SET historico_em = NULL, historico_cursor = NULL WHERE id = ?', [conversa.id]); // o histórico tenta de novo
    return itens;
  }
}

/**
 * Busca as pastas do Direct e grava o que for novo.
 * Na primeira vez traz só a primeira página de cada pasta, sem deixar nada como "não lida"; o resto vem pelo histórico.
 */
export async function sincronizar(perfilId) {
  const perfil = obterPerfil(perfilId);
  if (!perfil.ativo) return { conversas: 0, mensagens: 0 };
  const est = estadoDoPerfil(perfil.id);
  const historico = !est.historico_em;
  const inicio = agora();
  let lidas = 0;
  let novas = 0;
  try {
    const sessao = sessaoDoPerfil(perfil.id);
    const caixa = await pedir('inbox', { ...sessao, pasta: 'principal' });
    const listas = [{ pasta: 'principal', threads: caixa.threads }];
    for (const pasta of Object.keys(INTERVALO_PASTA_MS)) {
      const r = await buscarPasta(perfil, sessao, est, pasta);
      if (!r) continue;
      listas.push({ pasta, threads: r.threads });
      if (pasta === 'geral') devolverParaPrincipal(perfil, r);
    }
    for (const t of juntarPastas(listas)) {
      const conversa = await abrirConversaDaCaixa(perfil, t, caixa.meu_pk);
      if (!conversa) continue;
      const ultima = isoDeMicro(t.ultima_us);
      if (!historico && conversa.sync_em && ultima && ultima <= conversa.sync_em) continue;
      reconhecerPeloArroba(conversa.id);
      const itens = historico ? t.itens || [] : await mensagensNovas(perfil, sessao, conversa, t);
      lidas++;
      novas += gravarMensagens(perfil, conversa, itens, caixa.meu_pk, { historico });
      run('UPDATE ig_conversas SET sync_em = ? WHERE id = ?', [ultima || inicio, conversa.id]);
    }
  } catch (err) {
    if (err instanceof ErroMotor) { tratarErro(perfil.id, err, 'busca'); return { conversas: lidas, mensagens: novas, erro: err.tipo }; }
    throw err;
  }
  if (!estadoDoPerfil(perfil.id).parado) salvarEstadoPerfil(perfil.id, { erro: null });
  salvarEstadoPerfil(perfil.id, { ultima_busca_em: inicio, ...(historico ? { historico_em: inicio } : {}) });
  if (novas) emitir('instagram', { perfil: perfil.id, conversas: true });
  if (historico) {
    registrar(perfil.id, 'direct', `Conversas recentes importadas: ${lidas} conversa(s), ${novas} mensagem(ns). O histórico continua em segundo plano`);
    emitir('instagram', { login: true });
  }
  return { conversas: lidas, mensagens: novas };
}

/** Botão "Buscar mais antigas" da conversa: mais uma página para trás, na hora */
export async function buscarMaisAntigas(conversaId) {
  const conversa = get('SELECT * FROM ig_conversas WHERE id = ?', [conversaId]);
  const perfil = obterPerfil(conversa.perfil_id);
  if (!conversa.thread_id || (conversa.historico_em && !conversa.historico_cursor)) return { novas: 0, tem_mais: false };
  try {
    return await lerPagina(perfil, conversa);
  } catch (err) {
    if (err instanceof ErroMotor) throw new ErroHttp(422, tratarErro(perfil.id, err, 'mensagens antigas'));
    throw err;
  }
}

// ------------------------------------------------------------------ envio

/** Converte o que o Instagram não aceita direto (áudio → m4a, vídeo que não é mp4 → mp4). Devolve { caminho, apagar } */
async function prepararArquivo({ caminho, tipo, mime }) {
  const converter = tipo === 'audio' && !/mp4|m4a|aac/.test(mime) ? ['converterParaM4a', 'm4a'] : tipo === 'video' && !/mp4/.test(mime) ? ['converterParaMp4', 'mp4'] : null;
  if (!converter) return { caminho, apagar: false };
  const ffmpeg = await import('../../whatsapp/ffmpeg.js');
  const saida = path.join(os.tmpdir(), `crm-ig-${crypto.randomUUID()}.${converter[1]}`);
  await ffmpeg[converter[0]](caminho, saida);
  return { caminho: saida, apagar: true };
}

/** Manda uma mensagem numa conversa. mensagem: { texto } ou { arquivo: { caminho, mime, tipo } }. Devolve o id dela no Instagram. */
export async function enviar(perfil, conversa, mensagem) {
  const est = estadoDoPerfil(perfil.id);
  if (est.parado) throw new ErroHttp(409, est.erro || 'O Instagram está desconectado. Entre de novo em Instagram → Conectar.');
  if (est.pausado_ate && est.pausado_ate > agora()) throw new ErroHttp(429, `O Instagram pediu uma pausa: o CRM volta a enviar às ${new Date(est.pausado_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`);
  const pk = get('SELECT pk FROM ig_contatos WHERE perfil_id = ? AND igsid = ?', [perfil.id, conversa.igsid])?.pk || null;
  if (!conversa.thread_id && !pk) throw new ErroHttp(409, 'Esta conversa antiga ainda não apareceu na caixa do Instagram. Espere a próxima busca (menos de 1 minuto) e tente de novo.');
  const alvo = conversa.thread_id ? { thread_id: conversa.thread_id, pendente: ['solicitacoes', 'ocultas'].includes(conversa.pasta) } : { user_pk: pk };
  let r;
  try {
    const sessao = sessaoDoPerfil(perfil.id);
    if (mensagem.arquivo) {
      if (!conversa.thread_id) throw new ErroHttp(409, 'Mande uma mensagem de texto antes do primeiro arquivo nesta conversa');
      const prep = await prepararArquivo(mensagem.arquivo);
      try {
        r = await pedir('enviar_arquivo', { ...sessao, ...alvo, caminho: prep.caminho, tipo: mensagem.arquivo.tipo }, { tempoMs: 300000 });
      } finally {
        if (prep.apagar) fs.rmSync(prep.caminho, { force: true });
      }
    } else {
      r = await pedir('enviar_texto', { ...sessao, ...alvo, texto: mensagem.texto });
    }
  } catch (err) {
    if (err instanceof ErroMotor) throw new ErroHttp(ESPERA_LIMITE_MIN[err.tipo] ? 429 : 422, tratarErro(perfil.id, err, 'envio'));
    throw err;
  }
  if (alvo.pendente) run("UPDATE ig_conversas SET pasta = 'principal' WHERE id = ?", [conversa.id]); // responder aceita a solicitação
  return r.mid;
}

// ------------------------------------------------------------------ relógio

const rodando = new Set();
let relogio = null;
let instalarDepoisDe = 0;

/** Uma tarefa por vez em cada perfil (busca ou um passo do histórico) */
function executar(perfilId, tarefa) {
  if (rodando.has(perfilId)) return;
  rodando.add(perfilId);
  tarefa(perfilId)
    .catch((err) => console.error(`[instagram] Direct do perfil ${perfilId}:`, err.message))
    .finally(() => rodando.delete(perfilId));
}

/** Um passo do relógio: busca de cada perfil quando chegar a hora (com variação de ±30%) e, no intervalo, o histórico */
export function passo(agoraMs = Date.now()) {
  const cfg = lerConfig();
  if (!cfg.direct_ativo) return;
  const perfis = perfisAtivos().filter((p) => lerCredencial(chaveCred(p.id)));
  if (perfis.length && !instalado()) {
    // Uma atualização do CRM trouxe outra versão do motor: instala sozinho e volta a buscar
    if (agoraMs >= instalarDepoisDe) {
      instalarDepoisDe = agoraMs + REINSTALAR_MS;
      garantirInstalado().catch((err) => registrar(null, 'erro', err.message));
    }
    return;
  }
  for (const p of perfis.filter((x) => !rodando.has(x.id))) {
    const e = estadoDoPerfil(p.id);
    if (foraDoAr(p.id, new Date(agoraMs).toISOString())) continue;
    if (e.proxima_em && new Date(e.proxima_em).getTime() > agoraMs) {
      if (e.historico_em) executar(p.id, () => passoDoHistorico(p.id, agoraMs));
      continue;
    }
    const ms = cfg.intervalo_direct_seg * 1000 * (0.7 + Math.random() * 0.6);
    salvarEstadoPerfil(p.id, { proxima_em: new Date(agoraMs + ms).toISOString() });
    executar(p.id, sincronizar);
  }
}

/** Busca agora, sem esperar o relógio (ao conectar e no botão "Atualizar agora") */
export function buscarAgora(perfilId) {
  salvarEstadoPerfil(perfilId, { pausado_ate: null });
  if (!estadoDoPerfil(perfilId).parado) executar(perfilId, sincronizar);
}

export function iniciarRelogio() {
  relogio ||= setInterval(() => { try { passo(); } catch (err) { console.error('[instagram] relógio do Direct:', err.message); } }, 5000);
  relogio.unref?.();
}

export function pararRelogio() {
  clearInterval(relogio);
  relogio = null;
  pararMotor();
}
