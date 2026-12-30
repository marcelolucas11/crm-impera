// Logs do sistema (Equipe e integrações → Logs): erros, avisos, quedas e reinícios do CRM, com nome em português.
//
// De onde vêm os registros, sem mexer em cada módulo:
//  - console.error / console.warn do servidor (os módulos já escrevem "[whatsapp #2] ...", "[ia] ..." etc.);
//  - respostas de erro da API (errosDaApi): a tela recebe o nome do erro em vez de "Timed Out", e o erro fica guardado;
//  - erros que a tela do navegador manda (sem conexão, 502 do proxy, travamento da tela) — rota POST /api/logs/navegador;
//  - o vigia de quedas: a cada minuto o CRM grava "estou vivo"; ao ligar, se a execução anterior não se despediu,
//    registra "CRM desligou sem avisar" (ou "VPS reiniciou"), além de "CRM caiu" (erro grave) e "CRM ligou".
// O mesmo erro repetido em seguida vira uma linha só com "×N". Senhas, tokens e chaves são cobertos antes de gravar.
// Gravação em lote (a cada ~1,5 s), para uma rajada de erros não pesar no banco; antes de cair/desligar grava na hora.
import fs from 'node:fs';
import os from 'node:os';
import v8 from 'node:v8';
import path from 'node:path';
import { run, get, all, tx } from './db.js';
import { config, RAIZ_APP } from './config.js';
import { lerEstado, salvarEstado } from './estado.js';
import { emitir } from './tempoReal.js';
import { trechoDaQueda, causaProvavel, vigilancia } from './caixaPreta.js';
import { classificar, entradaDoCodigo, origemDoTexto, origemDaRota, textoParaTela } from './catalogoErros.js';

// Console de verdade (antes da captura): para escrever sem gerar outro log
export const consoleOriginal = { error: console.error.bind(console), warn: console.warn.bind(console), log: console.log.bind(console) };

const JUNTAR_MS = 30 * 60000; // repetiu em até 30 min: soma na mesma linha
const JANELA_MAX_MS = 12 * 3600000; // ...mas uma linha não junta mais de 12 h (um problema longo aparece por partes)
const MAX_PENDENTES = 300;
export const DIAS_GUARDADOS = Math.max(1, Number(process.env.LOGS_DIAS) || 30);
const MAX_LINHAS = 20000;

let bancoPronto = false;
let dentro = false; // não registra o próprio erro do registro (evita laço)
let relogio = null;
let descartados = 0;
const pendentes = new Map(); // chave → registro ainda não gravado
const abertos = new Map(); // chave → { id, criadoMs, ultimoMs } (linhas recentes que ainda somam repetições)

const iso = (ms = Date.now()) => new Date(ms).toISOString();

/** Cobre segredos (chaves de API, tokens, senhas, cookies) antes de gravar ou mostrar */
export function semSegredos(texto) {
  return String(texto ?? '')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-***')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, '***')
    .replace(/\/\/[^/@\s:]+:[^/@\s]+@/g, '//***@')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/((?:access_?token|refresh_?token|api_?key|apikey|x-api-key|client_?secret|secret|senha|password|sessionid|token)["']?\s*[:=]\s*["']?)[^"'&\s,;}]+/gi, '$1***')
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, (m) => `${m.slice(0, 4)}***`);
}

// Texto que identifica "o mesmo erro" (números, ids e horários não contam)
const normalizar = (t) => String(t || '').toLowerCase().replace(/\b[0-9a-f]{8,}\b/g, '#').replace(/\d+/g, '#').replace(/\s+/g, ' ').slice(0, 160);

// Junta os argumentos do console numa mensagem (primeira parte) e num detalhe (pilha do erro)
export function juntarArgs(args) {
  const partes = [];
  let detalhe = null;
  for (const a of args) {
    if (a instanceof Error) {
      const codigo = a.output?.statusCode || a.code;
      partes.push(`${a.name && a.name !== 'Error' ? `${a.name}: ` : ''}${a.message}${codigo ? ` (código ${codigo})` : ''}`);
      if (!detalhe && a.stack) detalhe = a.stack;
      if (a.cause instanceof Error) partes.push(`— causa: ${a.cause.message}`);
    } else if (typeof a === 'string') {
      // Pilha que veio como texto (err.stack): só o começo vai para a mensagem, o resto vira detalhe
      if (/\n\s+at\s/.test(a)) {
        const linhas = a.split('\n');
        const inicio = linhas.filter((l) => !/^\s+at\s/.test(l)).slice(0, 3).join(' ');
        partes.push(inicio);
        if (!detalhe) detalhe = a;
      } else partes.push(a);
    } else if (a && typeof a === 'object') {
      try { partes.push(JSON.stringify(a).slice(0, 600)); } catch { partes.push(String(a)); }
    } else if (a !== undefined) partes.push(String(a));
  }
  return { mensagem: partes.join(' ').replace(/\s+/g, ' ').trim(), detalhe };
}

/**
 * Registra um log. Sem código, o catálogo dá o nome pela mensagem/status.
 * nivel: erro | aviso | queda | info (sem nível: o do catálogo; erro sem nome usa nivelPadrao).
 * nivelMaximo: 'aviso' = nunca passa de aviso (console.warn). agrupar: separa repetições (ex.: por número do WhatsApp).
 * Devolve o código do erro.
 */
export function registrarLog({
  nivel = null, nivelPadrao = 'erro', nivelMaximo = null, origem = null, codigo = null, mensagem = '', detalhe = null,
  contexto = null, userId = null, status = null, agrupar = null,
} = {}) {
  if (dentro) return null;
  dentro = true;
  try {
    const msg = semSegredos(mensagem).slice(0, 2000);
    const org = origem || origemDoTexto(msg) || 'servidor';
    const entrada = codigo ? entradaDoCodigo(codigo) : classificar({ mensagem: msg, status, origem: org });
    const cod = codigo || entrada.codigo;
    let niv = nivel || (entrada.generico ? nivelPadrao : entrada.nivel) || 'erro';
    if (nivelMaximo === 'aviso' && (niv === 'erro' || niv === 'queda')) niv = 'aviso';
    const det = detalhe ? semSegredos(detalhe).slice(0, 6000) : null;
    let ctx = null;
    if (contexto) ctx = semSegredos(typeof contexto === 'string' ? contexto : JSON.stringify(contexto)).slice(0, 2000);
    const chave = `${org}|${cod}|${agrupar ?? ''}|${normalizar(msg)}`;
    const agora = Date.now();
    const p = pendentes.get(chave);
    if (p) {
      p.n++;
      p.ultimo = agora;
      p.mensagem = msg;
      if (det) p.detalhe = det;
      if (ctx) p.contexto = ctx;
      if (userId) p.userId = userId;
    } else if (pendentes.size >= MAX_PENDENTES) {
      descartados++;
    } else {
      pendentes.set(chave, { chave, nivel: niv, origem: org, codigo: cod, mensagem: msg, detalhe: det, contexto: ctx, userId: userId || null, n: 1, primeiro: agora, ultimo: agora });
    }
    agendarGravacao();
    return cod;
  } catch {
    return null;
  } finally {
    dentro = false;
  }
}

function agendarGravacao() {
  if (relogio || !bancoPronto) return;
  relogio = setTimeout(() => { relogio = null; gravarPendentes(); }, 1500);
  relogio.unref?.();
}

/** Grava no banco o que está esperando. Chamado sozinho a cada ~1,5 s, e na hora antes de cair ou desligar. */
export function gravarPendentes() {
  if (!bancoPronto || !pendentes.size) return 0;
  if (relogio) { clearTimeout(relogio); relogio = null; }
  const lote = [...pendentes.values()];
  pendentes.clear();
  if (descartados) {
    lote.push({ chave: `servidor|LOGS_DESCARTADOS|${Date.now()}`, nivel: 'aviso', origem: 'servidor', codigo: 'NAO_CATALOGADO', mensagem: `[logs] ${descartados} registro(s) não foram guardados: chegaram erros demais ao mesmo tempo.`, n: 1, primeiro: Date.now(), ultimo: Date.now() });
    descartados = 0;
  }
  dentro = true;
  let novos = 0;
  try {
    tx(() => {
      for (const p of lote) {
        const aberto = abertos.get(p.chave);
        if (aberto && p.primeiro - aberto.ultimoMs < JUNTAR_MS && p.ultimo - aberto.criadoMs < JANELA_MAX_MS) {
          const r = run(
            `UPDATE logs_sistema SET ultimo_em = ?, repeticoes = repeticoes + ?, mensagem = ?, detalhe = COALESCE(?, detalhe),
               contexto = COALESCE(?, contexto), user_id = COALESCE(?, user_id) WHERE id = ?`,
            [iso(p.ultimo), p.n, p.mensagem, p.detalhe || null, p.contexto || null, p.userId || null, aberto.id]
          );
          if (r.changes) { aberto.ultimoMs = p.ultimo; continue; }
        }
        const r = run(
          `INSERT INTO logs_sistema (criado_em, ultimo_em, nivel, origem, codigo, mensagem, detalhe, contexto, user_id, repeticoes, chave)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [iso(p.primeiro), iso(p.ultimo), p.nivel, p.origem, p.codigo, p.mensagem, p.detalhe || null, p.contexto || null, p.userId || null, p.n, p.chave]
        );
        abertos.set(p.chave, { id: Number(r.lastInsertRowid), criadoMs: p.primeiro, ultimoMs: p.ultimo });
        novos++;
      }
    });
  } catch (err) {
    consoleOriginal.error('[logs] não consegui gravar os logs:', err?.message || err);
  } finally {
    dentro = false;
  }
  // Linhas que já não somam repetições saem da memória
  if (abertos.size > 500) {
    const limite = Date.now() - JUNTAR_MS;
    for (const [k, v] of abertos) if (v.ultimoMs < limite) abertos.delete(k);
  }
  try { emitir('logs', { novos: lote.length }); } catch { /* sem tela aberta */ }
  return novos;
}

/** Banco aberto e migrado: a partir daqui os logs vão para o disco (o que chegou antes é gravado agora) */
export function ativarLogs() {
  bancoPronto = true;
  gravarPendentes();
}

/** Depois de apagar os logs pela tela: nada mais soma em linhas que não existem */
export function esquecerAbertos() {
  abertos.clear();
}

// ---------------------------------------------------------------- captura do console

let capturando = false;
function capturar(nivelPadrao, args) {
  if (dentro) return;
  try {
    const { mensagem, detalhe } = juntarArgs(args);
    if (!mensagem || mensagem.startsWith('[logs]')) return;
    registrarLog({ mensagem, detalhe, nivelPadrao, nivelMaximo: nivelPadrao === 'aviso' ? 'aviso' : null });
  } catch { /* o log nunca derruba nada */ }
}

/** Todo console.error vira log de erro e todo console.warn, de aviso (o texto continua saindo no terminal/crm.log) */
export function capturarConsole() {
  if (capturando) return;
  capturando = true;
  console.error = (...args) => { consoleOriginal.error(...args); capturar('erro', args); };
  console.warn = (...args) => { consoleOriginal.warn(...args); capturar('aviso', args); };
}

// ---------------------------------------------------------------- erros da API

// O proxy da VPS troca respostas 502/503/504 por uma página própria e a explicação do CRM se perde (a tela só via
// "Erro 502"). Respostas de erro do CRM com esses códigos saem como 424 (a explicação chega inteira à tela);
// assim, um 502 na tela passa a significar só uma coisa: o CRM estava fora do ar.
const TROCADOS_PELO_PROXY = new Set([502, 503, 504]);

/** Origem a partir do nome do módulo de criarRota ("agente" → ia) */
const origemDoModulo = (modulo) => origemDaRota(`/${modulo || ''}`);

/**
 * Middleware em /api: dá nome aos erros que voltam para a tela, troca o texto técnico (inglês/código) pelo nome em
 * português + o que fazer, e guarda nos logs os erros que não são simples avisos de preenchimento.
 */
export function errosDaApi(req, res, next) {
  const caminho = `${req.baseUrl || ''}${req.path || ''}`;
  const status = res.status.bind(res);
  res.status = (codigo) => {
    const c = Number(codigo);
    if (TROCADOS_PELO_PROXY.has(c)) {
      res.locals.statusOriginal = c;
      res.setHeader('X-Status-Original', String(c));
      return status(424);
    }
    return status(codigo);
  };
  const json = res.json.bind(res);
  res.json = (corpo) => {
    try {
      if (res.statusCode >= 400 && corpo && typeof corpo === 'object' && typeof corpo.erro === 'string' && !corpo.codigo) {
        const st = res.locals.statusOriginal || res.statusCode;
        const origem = origemDaRota(caminho);
        const entrada = classificar({ mensagem: corpo.erro, status: st, origem });
        const original = corpo.erro;
        corpo = { ...corpo, codigo: entrada.codigo, erro: entrada.tecnico ? textoParaTela(entrada, original) : original };
        if (!res.locals.logRegistrado && deveRegistrar(entrada, st, caminho)) {
          registrarLog({
            origem, codigo: entrada.codigo, mensagem: original, status: st,
            nivel: entrada.generico ? (st >= 500 ? 'erro' : 'aviso') : entrada.nivel,
            contexto: { rota: `${req.method} ${caminho}`, status: st },
            userId: req.user?.id,
          });
        }
      }
    } catch { /* nunca atrapalha a resposta */ }
    return json(corpo);
  };
  next();
}

function deveRegistrar(entrada, status, caminho) {
  if (/^\/api\/(logs|auth|eventos)(\/|$)/.test(caminho)) return false;
  if (entrada.registrar === false) return false;
  // "Erro interno": o erro de verdade (com a pilha) já foi guardado por logarErroDaRota
  if (entrada.codigo === 'ERRO_INTERNO') return false;
  if (status >= 500) return true;
  // 4xx com texto escrito para a pessoa ("Informe o nome") não é problema do sistema
  return !entrada.generico;
}

/** Erro de uma rota (5xx): escreve no terminal e guarda com a rota, o usuário e a pilha */
export function logarErroDaRota(err, req, res, { status = 500, modulo = null } = {}) {
  const caminho = `${req?.baseUrl || ''}${req?.path || ''}`;
  consoleOriginal.error(`[${modulo || 'erro'}]`, req?.method, caminho, err);
  const { mensagem, detalhe } = juntarArgs([err]);
  registrarLog({
    origem: modulo ? origemDoModulo(modulo) : origemDaRota(caminho),
    mensagem: mensagem || 'Erro sem mensagem', detalhe, status,
    contexto: { rota: `${req?.method} ${caminho}`, status },
    userId: req?.user?.id,
  });
  if (res?.locals) res.locals.logRegistrado = true;
}

// ---------------------------------------------------------------- quedas, reinícios e saúde

const ESTADO = 'crm_execucao';
const INICIO_PROCESSO = Date.now();
// Parado há mais tempo que isto quando a máquina ligou: não foi o reinício dela que derrubou o CRM
const PAROU_ANTES_MS = 5 * 60000;
let relogioSinal = null;
let relogioLimpeza = null;
let ultimoAvisoMemoria = 0;
let semProtecaoDesde = 0;
let ultimoAvisoVigia = 0;

export function versaoInstalada() {
  try { return fs.readFileSync(path.join(RAIZ_APP, 'VERSAO'), 'utf8').trim().split('\n')[0].replace(/^v/i, '') || config.version; } catch { return config.version; }
}

const memoriaAgora = () => {
  const m = process.memoryUsage();
  return { rss_mb: Math.round(m.rss / 1048576), heap_mb: Math.round(m.heapUsed / 1048576) };
};

export function duracao(segundos) {
  const s = Math.max(0, Math.round(Number(segundos) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} dia(s) e ${Math.round((s % 86400) / 3600)} h`;
}

// Memória alta: mais de metade da RAM da máquina (entre 1 e 2 GB) ou o limite do Node quase cheio
function conferirMemoria(mem) {
  const limiteRss = Math.max(1024, Math.min(2048, (os.totalmem() / 1048576) * 0.5));
  const heap = v8.getHeapStatistics();
  const heapQuaseCheio = heap.used_heap_size / heap.heap_size_limit > 0.85;
  if ((mem.rss_mb < limiteRss && !heapQuaseCheio) || Date.now() - ultimoAvisoMemoria < 6 * 3600000) return;
  ultimoAvisoMemoria = Date.now();
  registrarLog({
    nivel: 'aviso', origem: 'servidor', codigo: 'MEMORIA_ALTA',
    mensagem: `O CRM está usando ${mem.rss_mb} MB de memória (limite de alerta: ${Math.round(limiteRss)} MB).`,
    contexto: { ...mem, memoria_livre_mb: Math.round(os.freemem() / 1048576), memoria_total_mb: Math.round(os.totalmem() / 1048576) },
  });
}

function sinal() {
  const mem = memoriaAgora();
  try { salvarEstado(ESTADO, { ultimo_sinal: iso(), ...mem }); } catch { /* tenta no próximo minuto */ }
  conferirMemoria(mem);
  conferirVigia();
}

// O vigia ou a checagem por minuto sumiu há mais de 5 min: avisa antes da próxima queda (no máximo a cada 12 h)
function conferirVigia() {
  const v = vigilancia();
  if (v.vigia !== false && v.checagem !== false) { semProtecaoDesde = 0; return; }
  const agora = Date.now();
  semProtecaoDesde ||= agora;
  if (agora - semProtecaoDesde < 5 * 60000 || agora - ultimoAvisoVigia < 12 * 3600000) return;
  ultimoAvisoVigia = agora;
  registrarLog({
    nivel: 'aviso', origem: 'servidor', codigo: 'VIGIA_DESLIGADO',
    mensagem: v.vigia === false ? 'O vigia, que religa o CRM em segundos, não está rodando.' : 'A checagem por minuto (cron), que religa o CRM se o vigia sumir, não está rodando.',
    contexto: { vigia: v.vigia ? 'rodando' : 'parado', checagem: v.checagem ? 'rodando' : 'parada' },
  });
}

/**
 * Ao ligar: confere como terminou a execução anterior e registra queda/reinício/atualização.
 * Depois grava "estou vivo" a cada minuto (é por isso que dá para saber quando o CRM caiu sem avisar).
 */
export function iniciarMonitor() {
  const agora = Date.now();
  const anterior = lerEstado(ESTADO) || {};
  const versao = versaoInstalada();
  const maquinaLigouEm = agora - os.uptime() * 1000;
  let foraS = null;

  if (anterior.inicio) {
    const ultimo = Date.parse(anterior.ultimo_sinal || anterior.inicio);
    const parouEm = anterior.encerrou ? Date.parse(anterior.encerrou_em || anterior.ultimo_sinal || anterior.inicio) : ultimo;
    foraS = Math.max(0, Math.round((agora - parouEm) / 1000));
    if (!anterior.encerrou) {
      // A máquina ligou depois do último sinal do CRM: foi ela que reiniciou (VPS ou Mac)
      const maquina = maquinaLigouEm > ultimo;
      const mem = anterior.rss_mb ? ` Memória do CRM no último sinal: ${anterior.rss_mb} MB.` : '';
      const antesS = Math.round((maquinaLigouEm - ultimo) / 1000);
      const jaParado = maquina && antesS * 1000 > PAROU_ANTES_MS;
      registrarLog({
        nivel: 'queda', origem: 'servidor', codigo: jaParado ? 'CRM_JA_ESTAVA_FORA' : maquina ? 'VPS_REINICIOU' : 'CRM_PAROU_SEM_AVISO',
        mensagem: jaParado
          ? `O CRM já estava parado havia ${duracao(antesS)} quando a máquina foi religada. Ficou fora do ar por cerca de ${duracao(foraS)}.${mem}`
          : maquina
          ? `A máquina foi religada e o CRM voltou sozinho. Ficou fora do ar por cerca de ${duracao(foraS)}.${mem}`
          : `O CRM parou sem registrar o motivo e ficou fora do ar por cerca de ${duracao(foraS)} (pode ter parado até 1 min depois do último sinal).${mem}`,
        contexto: {
          ultimo_sinal: iso(ultimo), maquina_ligou_em: iso(maquinaLigouEm), versao_anterior: anterior.versao || null,
          rss_mb: anterior.rss_mb ?? null, heap_mb: anterior.heap_mb ?? null, memoria_total_mb: Math.round(os.totalmem() / 1048576),
        },
      });
    }
  }
  if (anterior.versao && anterior.versao !== versao) {
    registrarLog({ nivel: 'info', origem: 'servidor', codigo: 'CRM_ATUALIZADO', mensagem: `Versão ${anterior.versao} → ${versao}.`, contexto: { de: anterior.versao, para: versao } });
  }
  registrarLog({
    nivel: 'info', origem: 'servidor', codigo: 'CRM_LIGOU',
    mensagem: foraS === null
      ? `Versão ${versao}. Primeira vez com os logs ligados.`
      : `Versão ${versao}. Ficou fora do ar por ${duracao(foraS)}${anterior.motivo ? ` (parada anterior: ${anterior.motivo})` : ''}.`,
    contexto: { versao, fora_do_ar_s: foraS, pid: process.pid, node: process.version },
  });
  try {
    salvarEstado(ESTADO, {
      pid: process.pid, inicio: iso(INICIO_PROCESSO), ultimo_sinal: iso(), versao,
      encerrou: false, encerrou_em: null, motivo: null, ...memoriaAgora(),
    });
  } catch (err) { consoleOriginal.error('[logs] não consegui gravar o início:', err.message); }
  gravarPendentes();
  completarQuedas();

  clearInterval(relogioSinal);
  relogioSinal = setInterval(sinal, 60000);
  relogioSinal.unref?.();
  limparAntigos();
  clearInterval(relogioLimpeza);
  relogioLimpeza = setInterval(limparAntigos, 6 * 3600000);
  relogioLimpeza.unref?.();
}

/**
 * Põe nas quedas o que o vigia anotou no crm.log e a causa provável. Vale também para as que foram registradas antes de
 * existir a caixa-preta, enquanto o crm.log ainda alcançar aquele dia. pasta: só para os testes.
 */
export function completarQuedas({ pasta } = {}) {
  try {
    const quedas = all(
      `SELECT id, criado_em, codigo, contexto FROM logs_sistema
        WHERE codigo IN ('VPS_REINICIOU', 'CRM_PAROU_SEM_AVISO', 'CRM_JA_ESTAVA_FORA') AND detalhe IS NULL ORDER BY id DESC LIMIT 20`
    );
    for (const q of quedas) {
      let ctx;
      try { ctx = JSON.parse(q.contexto); } catch { continue; }
      const de = Date.parse(ctx?.ultimo_sinal);
      if (!de) continue;
      // A máquina ligou bem depois da última vida do CRM: o nome antigo ("Servidor foi reiniciado") escondia a queda
      const jaParado = q.codigo === 'VPS_REINICIOU' && Date.parse(ctx.maquina_ligou_em) - de > PAROU_ANTES_MS;
      const trecho = trechoDaQueda({ de, ate: Date.parse(q.criado_em), ...(pasta ? { pasta } : {}) });
      // Depois de um reinício da máquina, o vigia novo também anota ("ligado"): só conta o que veio antes dela ligar
      const anotacoes = (trecho?.anotacoes || []).filter((l) => !/\] [\d-]+ [\d:]+ ligado$|^-----/.test(l));
      if (trecho) ctx.causa = causaProvavel({ texto: trecho.texto, anotacoes });
      if (!trecho && !jaParado) continue;
      run('UPDATE logs_sistema SET codigo = ?, contexto = ?, detalhe = ? WHERE id = ?', [
        jaParado ? 'CRM_JA_ESTAVA_FORA' : q.codigo, JSON.stringify(ctx),
        trecho ? semSegredos(`O que ficou no log do servidor (crm.log) em volta da queda:\n${trecho.texto || '(nada anotado)'}`).slice(0, 6000) : null, q.id,
      ]);
    }
  } catch (err) { consoleOriginal.error('[logs] causa das quedas:', err?.message || err); }
}

export function pararMonitor() {
  clearInterval(relogioSinal);
  clearInterval(relogioLimpeza);
  relogioSinal = null;
  relogioLimpeza = null;
}

/** Desligamento pedido (SIGTERM/SIGINT: atualização, reinício, ./parar.sh) */
export function registrarDesligamento(motivo) {
  pararMonitor();
  if (!bancoPronto) return;
  registrarLog({
    nivel: 'info', origem: 'servidor', codigo: 'CRM_DESLIGADO',
    mensagem: `Desligamento pedido (${motivo}) depois de ${duracao((Date.now() - INICIO_PROCESSO) / 1000)} no ar.`,
    contexto: { sinal: motivo, no_ar_s: Math.round((Date.now() - INICIO_PROCESSO) / 1000) },
  });
  try { salvarEstado(ESTADO, { encerrou: true, encerrou_em: iso(), motivo: `desligado (${motivo})` }); } catch { /* banco fechando */ }
  gravarPendentes();
}

/** Erro grave que vai derrubar o CRM (uncaughtException): grava na hora, antes de sair */
export function registrarQueda(err) {
  pararMonitor();
  if (!bancoPronto) return;
  const { mensagem, detalhe } = juntarArgs([err]);
  const causa = classificar({ mensagem });
  registrarLog({
    nivel: 'queda', origem: 'servidor', codigo: 'CRM_CAIU',
    mensagem: `O CRM caiu por um erro grave: ${mensagem || 'sem mensagem'}`,
    detalhe,
    contexto: { causa: causa.generico ? null : causa.nome, no_ar_s: Math.round((Date.now() - INICIO_PROCESSO) / 1000) },
  });
  try { salvarEstado(ESTADO, { encerrou: true, encerrou_em: iso(), motivo: `caiu: ${(mensagem || '').slice(0, 120)}` }); } catch { /* ignora */ }
  gravarPendentes();
}

/** Apaga registros mais velhos que LOGS_DIAS (padrão 30) e mantém no máximo 20 mil linhas */
export function limparAntigos() {
  if (!bancoPronto) return;
  try {
    run('DELETE FROM logs_sistema WHERE ultimo_em < ?', [iso(Date.now() - DIAS_GUARDADOS * 86400000)]);
    const total = get('SELECT COUNT(*) AS n FROM logs_sistema')?.n || 0;
    if (total > MAX_LINHAS) {
      run('DELETE FROM logs_sistema WHERE id IN (SELECT id FROM logs_sistema ORDER BY ultimo_em ASC LIMIT ?)', [total - MAX_LINHAS]);
    }
  } catch (err) { consoleOriginal.error('[logs] limpeza:', err.message); }
}

/** Saúde do CRM agora (topo da tela de logs) */
export function saudeDoCrm() {
  const mem = memoriaAgora();
  let disco = null;
  try {
    const st = fs.statfsSync(path.dirname(config.dbFile));
    const total = st.blocks * st.bsize;
    const livre = st.bavail * st.bsize;
    disco = { livre_gb: +(livre / 1073741824).toFixed(1), total_gb: +(total / 1073741824).toFixed(1), livre_pct: total ? Math.round((livre / total) * 100) : null };
  } catch { /* sistema sem statfs */ }
  let bancoMb = null;
  try {
    bancoMb = [config.dbFile, `${config.dbFile}-wal`].reduce((s, f) => s + (fs.existsSync(f) ? fs.statSync(f).size : 0), 0);
    bancoMb = Math.round(bancoMb / 1048576);
  } catch { /* ignora */ }
  return {
    versao: versaoInstalada(),
    no_ar_desde: iso(INICIO_PROCESSO),
    maquina_ligada_desde: iso(Date.now() - os.uptime() * 1000),
    memoria_crm_mb: mem.rss_mb,
    memoria_maquina: { total_mb: Math.round(os.totalmem() / 1048576), livre_mb: Math.round(os.freemem() / 1048576) },
    disco,
    banco_mb: bancoMb,
    vigilancia: vigilancia(),
  };
}
