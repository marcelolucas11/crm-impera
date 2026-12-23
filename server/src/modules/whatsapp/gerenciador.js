// Gerencia os números de WhatsApp conectados por QR code (biblioteca Baileys — a mesma usada pela Evolution API).
// Cada número tem a sua sessão em ../dados/whatsapp/numero-<id>/ — nunca vai para o GitHub.
// Mídias, figurinhas e fotos de perfil ficam em ../arquivos/whatsapp/.
//
// Organização do módulo:
//   gerenciador.js  conexão (QR code, reconexão), eventos do WhatsApp, fotos de perfil, números
//   recebimento.js  mensagens recebidas → banco (ao vivo e em lote)
//   historico.js    importação do histórico (90 dias) e complemento por conversa
//   ligacao.js      conversa ↔ lead (telefone, 9º dígito, LID)
//   envio.js        tudo que o CRM manda (texto, mídia, figurinha, enquete...) e ações nas mensagens
//   chamadas.js     chamadas recebidas, recusar, link de chamada
//   figurinhas.js   figurinhas favoritas (celular e CRM) e recentes
//   presenca.js     online / visto por último / digitando
//   conversas.js    caixa de entrada (lista, filtros, estado das conversas)
//
// Atenção: conexão por QR code não é oficial. O WhatsApp pode banir números que mandam
// mensagens em massa ou de forma automatizada. Este módulo só envia o que uma pessoa faz no CRM,
// com um intervalo mínimo entre envios.
import { paraCadaAmbienteSync, noAmbiente, semAmbiente, donoDoNumero, ambienteAtual, ambienteParaGravar, recarregarAmbientes, nomeDoAmbiente } from '../../ambiente.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, all, run, agora } from '../../db.js';
import { config } from '../../config.js';
import { emitir } from '../../tempoReal.js';
import { memoizar } from '../../cache.js';
import {
  instancias, estado, socketConectado, algumConectado, avisar, carregarBaileys, definirBiblioteca, esperar,
} from './instancias.js';
import {
  gravarMensagem, aoAtualizarMensagens, aoReceberRecibos, aoAtualizarContatos, aplicarMapeamentos, aplicarEstadoChats,
  completarNomesDosGrupos, mensagemOriginal,
} from './recebimento.js';
import { aoReceberHistorico, aoConectar, agendarReligar, progressoDe, celularDeuSinal } from './historico.js';
import { aoReceberChamadas } from './chamadas.js';
import { aoAtualizarPresenca } from './presenca.js';
import { loggerComFigurinhas } from './figurinhas.js';
import { enviadaRecente } from './envio.js';
import { religarTudo } from './ligacao.js';
import * as ff from './ffmpeg.js';
import { registrarLog } from '../../logs.js';
import { avisarGancho } from '../../ganchos.js';
import { codigoDaDesconexao } from '../../catalogoErros.js';
import { confirmarStatusDosContatos } from './statusDosContatos.js';
import { anotarPedido, retratoDaQueda, guardarQueda, resumoDasQuedas } from './quedas.js';
import { registrarGrupo, sincronizarGrupos } from './gruposDoNumero.js';

const pastaMidia = () => path.join(config.filesDir, 'whatsapp');
const absoluto = (rel) => path.join(config.filesDir, rel);
const pastaDe = (id) => path.join(config.whatsapp.pastaSessoes, `numero-${id}`);
const temSessao = (id) => fs.existsSync(path.join(pastaDe(id), 'creds.json'));
const apagarSessao = (id) => fs.rmSync(pastaDe(id), { recursive: true, force: true });

// ---------------------------------------------------------------- versão do WhatsApp Web
// O WhatsApp recusa conexões de versões antigas do WhatsApp Web: o servidor fecha a conexão logo na
// abertura ("Connection Terminated") e nenhum número conecta, nem os novos. A versão que vem dentro da
// biblioteca envelhece, então o CRM pergunta a versão atual ao WhatsApp e guarda por algumas horas.
// WHATSAPP_VERSAO=2,3000,123456 no .env fixa uma versão manualmente.
const VERSAO_VALIDA_MS = 6 * 3600000;
let versaoAtual = null; // { versao: [a, b, c], em, atual }
let buscandoVersao = null;

function versaoDoEnv() {
  const v = String(process.env.WHATSAPP_VERSAO || '').split(/[.,\s]+/).filter(Boolean).map(Number);
  return v.length === 3 && v.every((n) => Number.isInteger(n) && n >= 0) ? v : null;
}

export async function versaoWhatsApp(lib, { renovar = false } = {}) {
  const fixa = versaoDoEnv();
  if (fixa) return fixa;
  const valida = versaoAtual && versaoAtual.atual && Date.now() - versaoAtual.em < VERSAO_VALIDA_MS;
  if (valida && !renovar) return versaoAtual.versao;
  if (!lib.fetchLatestWaWebVersion) return versaoAtual?.versao;
  buscandoVersao ||= (async () => {
    try {
      const r = await lib.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10000) });
      if (r?.isLatest && Array.isArray(r.version)) {
        if (versaoAtual?.versao?.join('.') !== r.version.join('.')) console.log(`[whatsapp] versão do WhatsApp Web: ${r.version.join('.')}`);
        versaoAtual = { versao: r.version, em: Date.now(), atual: true };
      } else {
        console.warn(`[whatsapp] não consegui consultar a versão do WhatsApp Web (${r?.error?.message || 'sem resposta'}); usando ${(versaoAtual?.versao || r?.version || []).join('.')}`);
        // Guarda a tentativa por 5 minutos para não consultar a cada reconexão
        versaoAtual = { versao: versaoAtual?.versao || r?.version, em: Date.now() - VERSAO_VALIDA_MS + 300000, atual: Boolean(versaoAtual?.atual) };
      }
    } finally {
      buscandoVersao = null;
    }
    return versaoAtual.versao;
  })();
  return buscandoVersao;
}
export function esquecerVersao() {
  versaoAtual = null;
}

// Cria o socket do Baileys. Substituível nos testes.
let fabricaSocket = async (id, lib, opcoes = {}) => {
  const log = await loggerComFigurinhas(id);
  const { state, saveCreds } = await lib.useMultiFileAuthState(pastaDe(id));
  const criar = lib.makeWASocket || lib.default;
  const historico = config.whatsapp.historicoDias > 0;
  const version = opcoes.versao;
  const sock = criar({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: lib.makeCacheableSignalKeyStore(state.keys, log) },
    logger: log,
    // "Desktop" + syncFullHistory = o celular manda o histórico completo, como para o WhatsApp do computador.
    // Windows (WIN_HYBRID, ver corrigirPlataforma): o WhatsApp recusa "Mac OS" Desktop desde 30/06/2026.
    browser: lib.Browsers.windows('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: historico,
    // Processa todos os tipos de lote do histórico (INITIAL_BOOTSTRAP, RECENT, FULL, ON_DEMAND...)
    shouldSyncHistoryMessage: () => historico,
    generateHighQualityLinkPreview: false,
    getMessage: async (key) => enviadaRecente(key.id) || mensagemOriginal(lib, key.id)?.message || undefined,
  });
  return { sock, saveCreds };
};
export function definirFabricaSocket(fn, libFalsa) {
  fabricaSocket = fn;
  if (libFalsa) definirBiblioteca(libFalsa);
}

// Números do ambiente atual (os dele e os liberados para ele). dono = o número é deste ambiente (pode ligar a Alice,
// conectar, renomear); senão é só para atendimento humano.
export function listarNumeros({ todos = false } = {}) {
  const atual = ambienteAtual();
  return all(`SELECT id, name, phone, created_at, ambiente_id, ia_atende, rodizio, historico_auto FROM wa_instances ${todos ? '' : 'WHERE num_ok(id)'} ORDER BY id`).map((n) => {
    const e = estado(n.id);
    return {
      ...n, ia_atende: Boolean(n.ia_atende), rodizio: Boolean(n.rodizio), historico_auto: Boolean(n.historico_auto),
      dono: !atual || n.ambiente_id === atual, ambiente_nome: nomeDoAmbiente(n.ambiente_id),
      status: e.status, qr: e.qr, erro: e.erro, historico: progressoDe(n.id), quedas: resumoDasQuedas(n.id),
    };
  });
}

export async function conectar(id) {
  const e = estado(id);
  if (e.sock) return;
  clearTimeout(e.timer);
  if (e.status === 'desconectado' || e.status === 'erro') e.tentativas = 0;
  e.parando = false;
  e.status = 'conectando';
  e.erro = null;

  let lib;
  try {
    lib = await carregarBaileys();
  } catch (err) {
    e.status = 'erro';
    e.erro = `A biblioteca do WhatsApp não carregou: ${err.message}`;
    return;
  }
  fs.mkdirSync(pastaDe(id), { recursive: true });
  e.mostrouQr = false;
  // Se a última conexão foi fechada pelo WhatsApp logo na abertura, consulta a versão de novo
  const versao = await versaoWhatsApp(lib, { renovar: Boolean(e.versaoRecusada) }).catch(() => undefined);
  e.versaoRecusada = false;
  let criado;
  try {
    criado = await fabricaSocket(id, lib, { versao });
  } catch (err) {
    e.status = 'erro';
    e.erro = `Não foi possível iniciar a conexão: ${err.message}`;
    avisar({ numeros: true });
    return;
  }
  if (e.parando || e.sock) { // desconectado (ou conectado por outro clique) enquanto preparava
    try { criado.sock.end?.(undefined); } catch { /* ignora */ }
    return;
  }
  const { sock, saveCreds } = criado;
  e.sock = sock;
  e.abriu = false;
  // Sem isto o WhatsApp derruba a conexão a cada 50 minutos (ver statusDosContatos.js)
  confirmarStatusDosContatos(sock, (err) => console.warn(`[whatsapp #${id}] não confirmei o status de um contato:`, err.message));

  // Tudo o que chega por este número roda no ambiente dono dele (o lead novo nasce lá, a IA de lá decide).
  // O dono é conferido a cada evento: se o ADM passar o número para outro ambiente, o próximo evento já vai para o novo.
  const noDono = (fn) => noAmbiente(donoDoNumero(id), fn);
  const protegido = (nome, fn) => (...args) => {
    noDono(() => Promise.resolve()
      .then(() => fn(...args))
      .catch((err) => console.error(`[whatsapp #${id}] erro em ${nome}:`, err.message)));
  };

  // Depois que a sessão é apagada (desconectado pelo celular), o Baileys ainda pode tentar salvar:
  // ignora esses salvamentos para não recriar uma sessão quebrada nem derrubar o servidor
  sock.ev.on('creds.update', (...args) => {
    if (!fs.existsSync(pastaDe(id))) return; // sessão apagada
    Promise.resolve(saveCreds(...args)).catch((err) => console.error(`[whatsapp #${id}] erro ao salvar sessão:`, err.message));
  });
  sock.ev.on('connection.update', (u) => noDono(() => aoAtualizarConexao(id, sock, u, lib)));
  sock.ev.on('messages.upsert', protegido('mensagem', async ({ messages, type }) => {
    // Mensagem enviada pelo próprio celular: ele está acordado, a importação do histórico pode continuar já
    if (type === 'notify' && (messages || []).some((m) => m?.key?.fromMe)) celularDeuSinal(id);
    for (const m of messages || []) {
      await gravarMensagem(id, sock, lib, m, type === 'notify' ? 'ao_vivo' : 'offline').catch((err) =>
        console.error(`[whatsapp #${id}] erro ao gravar mensagem:`, err.message)
      );
    }
  }));
  // Lotes do histórico são processados um de cada vez, na ordem em que chegam
  let filaHistorico = Promise.resolve();
  sock.ev.on('messaging-history.set', (dados) => {
    filaHistorico = filaHistorico
      .then(() => noDono(() => aoReceberHistorico(id, sock, lib, dados)))
      .catch((err) => console.error(`[whatsapp #${id}] erro no histórico:`, err.message));
  });
  sock.ev.on('messages.update', protegido('atualização', (lista) => aoAtualizarMensagens(lib, lista)));
  sock.ev.on('message-receipt.update', protegido('recibos', (lista) => aoReceberRecibos(lista)));
  sock.ev.on('contacts.upsert', protegido('contatos', (lista) => aoAtualizarContatos(lib, lista)));
  sock.ev.on('contacts.update', protegido('contatos', (lista) => aoAtualizarContatos(lib, lista)));
  sock.ev.on('chats.upsert', protegido('conversas', (lista) => aplicarEstadoChats(lib, id, lista, { historico: true })));
  sock.ev.on('chats.update', protegido('conversas', (lista) => aplicarEstadoChats(lib, id, lista)));
  sock.ev.on('groups.upsert', protegido('grupos', (lista) => { // entrou num grupo novo
    aoAtualizarContatos(lib, lista);
    for (const g of lista || []) if (g?.id) registrarGrupo(id, g.id);
  }));
  sock.ev.on('groups.update', protegido('grupos', (lista) => aoAtualizarContatos(lib, lista)));
  sock.ev.on('lid-mapping.update', protegido('lid', (m) => aplicarMapeamentos(lib, Array.isArray(m) ? m : [m])));
  sock.ev.on('presence.update', protegido('presença', (p) => aoAtualizarPresenca(lib, p)));
  sock.ev.on('call', protegido('chamada', (lista) => aoReceberChamadas(id, sock, lib, lista)));
}

function aoAtualizarConexao(id, sock, u, lib) {
  const e = estado(id);
  if (e.sock !== sock) return; // evento de um socket antigo

  if (u.qr) {
    e.abriu = true; // o WhatsApp aceitou a conexão (mandou QR code)
    e.qr = u.qr;
    e.status = 'aguardando_qr';
    e.mostrouQr = true;
  }

  if (u.connection === 'open') {
    const voltouDeQueda = e.tentativas > 0 || Boolean(e.erro);
    e.abriu = true;
    e.status = 'conectado';
    e.qr = null;
    e.erro = null;
    e.tentativas = 0;
    e.conectadoEm = Date.now();
    const telefone = lib.jidDecode(sock.user?.id)?.user;
    if (telefone) run('UPDATE wa_instances SET phone = ? WHERE id = ?', [telefone, id]);
    console.log(`[whatsapp #${id}] conectado${telefone ? ` (${telefone})` : ''}`);
    // Logs: guarda quando o número voltou (com quantas tentativas), para ver quanto tempo ficou fora
    registrarLog({
      nivel: 'info', origem: 'whatsapp', codigo: 'WA_CONECTADO',
      mensagem: `Número #${id}${telefone ? ` (${telefone})` : ''} conectado${voltouDeQueda ? ' de novo, depois de uma queda' : ''}.`,
      contexto: { numero: id, telefone: telefone || null },
      agrupar: id,
    });
    // Conexão nova pelo QR code: depois que o celular mandar o histórico, o CRM completa os 90 dias
    aoConectar(id, { conexaoNova: Boolean(e.mostrouQr || e.conexaoNova) });
    avisarGancho('whatsapp:conectou', { instanciaId: id });
    e.conexaoNova = false;
    setTimeout(async () => {
      if (!socketConectado(id)) return;
      await sincronizarGrupos(id, sock).catch((err) => console.warn(`[whatsapp #${id}] não consegui ler os grupos do número:`, err.message));
      completarNomesDosGrupos(lib, sock).catch(() => {});
    }, 20000).unref?.();
    avisar({ numeros: true });
  }

  if (u.connection === 'close') {
    const codigo = u.lastDisconnect?.error?.output?.statusCode;
    const motivos = lib.DisconnectReason;
    const aguardavaQr = e.status === 'aguardando_qr';
    e.sock = null;
    e.qr = null;
    avisar({ numeros: true });

    if (e.parando) {
      e.status = 'desconectado';
      return;
    }
    // Logs: toda queda do número vira um registro com nome em português (o código do WhatsApp vai no detalhe).
    // Quedas que o CRM resolve sozinho (reconecta) são aviso; as que pedem ação (QR code de novo, número recusado) são erro.
    const textoQueda = u.lastDisconnect?.error?.message || (codigo ? `código ${codigo}` : 'sem resposta');
    const codigoLog = aguardavaQr && codigo !== motivos.restartRequired ? 'WA_QR_EXPIROU' : codigoDaDesconexao(codigo, textoQueda);
    const exigeAcao = codigoLog !== 'WA_ENCERROU_CONEXAO'
      && [motivos.loggedOut, motivos.forbidden, motivos.connectionReplaced, motivos.badSession, motivos.multideviceMismatch].includes(codigo);
    const retrato = retratoDaQueda(e, u.lastDisconnect?.error);
    if (e.conectadoEm) guardarQueda(id, { codigo: codigo ?? null, ...retrato });
    e.conectadoEm = null;
    registrarLog({
      origem: 'whatsapp',
      nivel: exigeAcao || ['WA_QR_EXPIROU', 'WA_REINICIO_PEDIDO'].includes(codigoLog) ? null : 'aviso',
      codigo: codigoLog,
      mensagem: `Número #${id}: ${textoQueda}${codigo ? ` (código ${codigo})` : ''}`,
      contexto: { numero: id, codigo_whatsapp: codigo ?? null, tentativa: e.tentativas + 1, ...retrato },
      agrupar: id,
    });
    if (codigo === motivos.loggedOut) {
      apagarSessao(id);
      e.status = 'desconectado';
      e.erro = 'O número foi desconectado pelo celular. Conecte de novo pelo QR code.';
      console.log(`[whatsapp #${id}] sessão encerrada pelo celular`);
      return;
    }
    if (codigo === motivos.connectionReplaced) {
      e.status = 'desconectado';
      e.erro = 'Este número foi aberto em outro lugar (outro computador rodando o CRM?). Clique em Conectar para retomar aqui.';
      return;
    }
    if (codigo === motivos.forbidden) {
      e.status = 'erro';
      e.erro = 'O WhatsApp recusou a conexão deste número.';
      return;
    }
    if (aguardavaQr && codigo !== motivos.restartRequired) {
      e.status = 'desconectado';
      e.erro = 'O QR code expirou. Clique em Conectar para gerar outro.';
      return;
    }
    // Fechada pelo WhatsApp antes de aceitar (sem QR code nem conexão): normalmente a versão do
    // WhatsApp Web ficou velha. A próxima tentativa consulta a versão atual.
    const recusadaNaAbertura = codigo === motivos.connectionClosed && !e.abriu;
    if (recusadaNaAbertura) e.versaoRecusada = true;
    // Depois de ler o QR code, o WhatsApp pede um reinício: a próxima conexão ainda é "nova"
    if (codigo === motivos.restartRequired && e.mostrouQr) e.conexaoNova = true;

    e.tentativas++;
    const motivo = u.lastDisconnect?.error?.message || (codigo ? `código ${codigo}` : 'sem resposta');
    const jaConectou = Boolean(get('SELECT phone FROM wa_instances WHERE id = ?', [id])?.phone);
    if (!jaConectou && e.tentativas >= 5) {
      e.status = 'desconectado';
      e.erro = `Não foi possível falar com o WhatsApp (${motivo}). Verifique a internet e clique em Conectar.`;
      registrarLog({ origem: 'whatsapp', codigo: 'WA_SEM_RESPOSTA', mensagem: `Número #${id}: ${e.erro}`, contexto: { numero: id, tentativas: e.tentativas }, agrupar: id });
      return;
    }
    const espera = codigo === motivos.restartRequired ? 0 : Math.min(60, 2 ** Math.min(e.tentativas, 6)) * 1000;
    e.status = 'reconectando';
    e.erro = codigo === motivos.restartRequired
      ? null
      : recusadaNaAbertura
        ? `O WhatsApp fechou a conexão na abertura (${motivo}). Atualizando a versão e tentando de novo em ${Math.round(espera / 1000)} s.`
        : `Conexão caiu (${motivo}). Nova tentativa em ${Math.round(espera / 1000)} s.`;
    e.timer = setTimeout(() => conectar(id).catch((err) => { e.status = 'erro'; e.erro = err.message; }), espera);
    e.timer.unref?.();
  }
}

// ---------------------------------------------------------------- fotos de perfil
// A tela pergunta quais contatos têm foto (consultarFotos). O que ainda não se sabe entra numa fila
// que consulta o WhatsApp um contato por vez; quando chega foto nova, a tela é avisada (evento "fotos").

const FOTO_VALIDA_MS = 3 * 86400000;
const SEM_FOTO_VALIDO_MS = 86400000;
const filaFotos = [];
const naFila = new Set();
let consultandoFotos = false;

// Fotos já consultadas, lidas do banco uma vez e reaproveitadas até a tabela mudar (a tela pergunta por centenas de
// contatos de uma vez, e antes cada um era uma consulta no banco + uma ida ao disco a cada pergunta)
const fotosConhecidas = () => memoizar('wa|fotos', ['wa_photos'], 10 * 60000, () => {
  const mapa = new Map();
  for (const r of all('SELECT jid, path, checked_at FROM wa_photos')) mapa.set(r.jid, { path: r.path, checked_at: r.checked_at });
  return mapa;
});

function fotoNoCache(jid) {
  const r = fotosConhecidas().get(jid);
  if (!r) return { conhecida: false };
  if (r.existe === undefined) r.existe = Boolean(r.path) && fs.existsSync(absoluto(r.path));
  if (r.existe && r.versao === undefined) r.versao = crypto.createHash('sha1').update(r.checked_at).digest('hex').slice(0, 8);
  const idade = Date.now() - new Date(r.checked_at).getTime();
  return {
    conhecida: r.path ? r.existe && idade < FOTO_VALIDA_MS : idade < SEM_FOTO_VALIDO_MS,
    caminho: r.existe ? absoluto(r.path) : null,
    versao: r.existe ? r.versao : null,
  };
}

async function consultarFotoNoWhatsApp(e, jid) {
  let url = null;
  try {
    anotarPedido(e, 'foto');
    url = await e.sock.profilePictureUrl(jid, 'preview', 8000);
  } catch (err) {
    const codigo = Number(err?.output?.statusCode || err?.data);
    // 401/403/404 = contato sem foto ou foto privada. Outros erros: tenta de novo mais tarde.
    if (![401, 403, 404].includes(codigo) && !/item-not-found|not-authorized|forbidden/i.test(err.message || '')) return false;
  }
  let rel = null;
  if (url) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) return false;
      rel = path.join('whatsapp', 'fotos', `${crypto.createHash('sha1').update(jid).digest('hex').slice(0, 20)}.jpg`);
      fs.mkdirSync(path.dirname(absoluto(rel)), { recursive: true });
      fs.writeFileSync(absoluto(rel), Buffer.from(await resp.arrayBuffer()));
    } catch {
      return false;
    }
  }
  run(
    'INSERT INTO wa_photos (jid, path, checked_at) VALUES (?, ?, ?) ON CONFLICT(jid) DO UPDATE SET path = excluded.path, checked_at = excluded.checked_at',
    [jid, rel, agora()]
  );
  return Boolean(rel);
}

async function processarFilaFotos() {
  if (consultandoFotos) return;
  consultandoFotos = true;
  let novas = 0;
  try {
    while (filaFotos.length) {
      // Foto de perfil é pública e fica num cache só: qualquer número conectado serve para buscar
      const e = semAmbiente(() => algumConectado());
      if (!e) break;
      const jids = filaFotos.shift();
      naFila.delete(jids[0]);
      // Tenta cada identificador do contato até achar uma foto (no máximo 2 consultas)
      for (const jid of jids.slice(0, 2)) {
        if (fotoNoCache(jid).conhecida) continue;
        if (await consultarFotoNoWhatsApp(e, jid)) { novas++; break; }
        await esperar(400);
      }
      if (novas && (novas % 5 === 0 || !filaFotos.length)) emitir('fotos', {});
      // Ritmo de uma pessoa abrindo conversas, para não chamar a atenção do WhatsApp
      await esperar(400);
    }
  } finally {
    consultandoFotos = false;
    if (novas) emitir('fotos', {});
  }
}

/**
 * Recebe uma lista de "contatos" (cada um = lista de identificadores) e devolve, para cada um,
 * a versão da foto (texto) ou null. Contatos ainda não consultados entram na fila.
 */
export function consultarFotos(contatos) {
  const conectado = Boolean(algumConectado());
  const resultado = contatos.map((jids) => {
    let desconhecida = false;
    for (const jid of jids) {
      const c = fotoNoCache(jid);
      if (c.caminho && (c.conhecida || !conectado)) return c.versao;
      if (!c.conhecida) desconhecida = true;
    }
    // A foto antiga serve enquanto a nova não chega
    const antiga = jids.map(fotoNoCache).find((c) => c.caminho);
    if (desconhecida && conectado && jids.length && !naFila.has(jids[0])) {
      naFila.add(jids[0]);
      filaFotos.push(jids);
    }
    return antiga?.versao || null;
  });
  if (filaFotos.length) processarFilaFotos().catch(() => {});
  return resultado;
}

// Arquivo da foto já baixada (sem consultar o WhatsApp)
export function arquivoDaFoto(jids) {
  for (const jid of jids) {
    const c = fotoNoCache(jid);
    if (c.caminho) return c.caminho;
  }
  return null;
}

// ---------------------------------------------------------------- números

// Número novo: o dono é o ambiente em que foi criado (ou o principal, sem ambiente)
export function criarNumero(nome, ambienteId = ambienteParaGravar()) {
  const { lastInsertRowid } = run('INSERT INTO wa_instances (name, ambiente_id) VALUES (?, ?)', [nome, ambienteId || null]);
  recarregarAmbientes();
  return Number(lastInsertRowid);
}

export async function desconectar(id) {
  const e = estado(id);
  e.parando = true;
  clearTimeout(e.timer);
  const sock = e.sock;
  e.sock = null;
  if (sock) {
    try { await sock.logout(); } catch { /* já desconectado */ }
    try { sock.end?.(undefined); } catch { /* ignora */ }
  }
  apagarSessao(id);
  e.status = 'desconectado';
  e.qr = null;
  e.erro = null;
  avisar({ numeros: true });
}

export async function removerNumero(id) {
  await desconectar(id);
  run('DELETE FROM wa_instances WHERE id = ?', [id]);
  instancias.delete(id);
  recarregarAmbientes();
}

export async function iniciarTodos() {
  fs.mkdirSync(pastaMidia(), { recursive: true });
  ff.ffmpeg().catch(() => {});
  // Na subida: liga ao lead toda conversa que ainda não estava ligada (barato e idempotente)
  try {
    // Em cada ambiente: as conversas dos números dele com os leads dele
    const n = paraCadaAmbienteSync(() => religarTudo()).reduce((a, b) => a + (b || 0), 0);
    if (n) console.log(`[whatsapp] ${n} conversa(s) ligada(s) a leads`);
  } catch (err) {
    console.error('[whatsapp] erro ao religar conversas e leads:', err.message);
  }
  for (const { id } of all('SELECT id FROM wa_instances')) {
    if (temSessao(id)) await conectar(id).catch((err) => console.error(`[whatsapp #${id}] não conectou:`, err.message));
  }
}

// Desliga sem encerrar as sessões (usado ao parar o CRM)
export function pararTodos() {
  for (const e of instancias.values()) {
    e.parando = true;
    clearTimeout(e.timer);
    try { e.sock?.end?.(undefined); } catch { /* ignora */ }
    e.sock = null;
  }
}

export const numeroExiste = (id) => Boolean(get('SELECT 1 FROM wa_instances WHERE id = ?', [id]));
export { agendarReligar, socketConectado };
