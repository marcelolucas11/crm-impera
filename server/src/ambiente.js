// Ambientes: cada pessoa tem o seu (WhatsApp, kanban, leads, Alice SDR, follow-up, organizador, Selene, Calendly...).
//
// Como o ambiente chega até o banco: toda requisição logada (exigirLogin) e toda rotina em segundo plano roda "dentro" de
// um ambiente (AsyncLocalStorage). As consultas filtram com a função SQL amb_ok(coluna_ambiente):
//   - dentro de um ambiente: só as linhas daquele ambiente (ou dos ambientes do escopo, na visão "Todos");
//   - fora de qualquer ambiente (rotina interna que ainda percorre tudo): sem filtro.
// Gravações informam o ambiente com ambienteParaGravar() (o atual ou, sem contexto, o principal).
//
// Regra de ouro: cada número de WhatsApp e cada perfil do Instagram tem UM ambiente dono (wa_instances.ambiente_id,
// ig_perfis.ambiente_id). Só a IA do dono envia por ele (ver whatsapp/autorizacao.js).
import { AsyncLocalStorage } from 'node:async_hooks';
import { get, all, run, geracao, registrarFuncaoSql } from './db.js';

const als = new AsyncLocalStorage();

/** Ambiente em que o código está rodando agora (null = rotina interna, sem ambiente) */
export const ambienteAtual = () => als.getStore()?.ambienteId ?? null;
/** Contexto completo: { ambienteId, escopo (Set|null), userId } */
export const contextoAtual = () => als.getStore() || null;

/** Roda fn dentro do ambiente (tudo o que ela chamar, inclusive depois de await, enxerga esse ambiente) */
export function noAmbiente(ambienteId, fn, extra = {}) {
  carregar();
  const id = Number(ambienteId) || null;
  // Sem ambiente (banco sem ambientes, número sem dono): roda como rotina interna, sem filtro
  if (!id) return als.exit(fn);
  return als.run({ ambienteId: id, escopo: null, ...extra }, fn);
}

/** Roda fn no ambiente da pessoa (a Selene de cada um trabalha sempre no ambiente do dono) */
export function noAmbienteDoUsuario(userId, fn) {
  return noAmbiente(ambienteDoUsuario(userId), fn, { userId: Number(userId) || null });
}

/** Visão "Todos os ambientes" (estatísticas): as consultas enxergam todos os ambientes do escopo */
export function emVariosAmbientes(ids, fn, extra = {}) {
  carregar();
  const lista = [...new Set((ids || []).map(Number).filter(Boolean))];
  return als.run({ ambienteId: lista[0] || null, escopo: new Set(lista), ...extra }, fn);
}

/** Sai de qualquer ambiente (rotina interna que precisa ver tudo) */
export const semAmbiente = (fn) => als.exit(fn);

// ------------------------------------------------------------------ cache (ambientes, donos e acessos dos números)

let cache = null;
let geracaoCache = null;
const TABELAS = ['ambientes', 'wa_instances', 'ambiente_numeros', 'ig_perfis', 'ambiente_ig_perfis', 'users'];
// Dentro de uma consulta (funções SQL) não dá para consultar o banco de novo: usa o cache como está
const emCache = () => cache || carregar();

function vazio() {
  return { ambientes: new Map(), porUsuario: new Map(), donoNumero: new Map(), acessoNumeros: new Map(), donoPerfil: new Map(), acessoPerfis: new Map(), principal: null };
}

function carregar(forcar = false) {
  const g = geracao(TABELAS);
  if (!forcar && cache && g === geracaoCache) return cache;
  const novo = vazio();
  try {
    for (const a of all('SELECT a.id, a.user_id, a.nome, a.arquivado_em, u.name AS usuario, u.active AS ativo, u.cargo, u.role FROM ambientes a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id')) {
      novo.ambientes.set(a.id, a);
      if (a.user_id) novo.porUsuario.set(a.user_id, a.id);
    }
    const semDono = [];
    for (const n of all('SELECT id, ambiente_id FROM wa_instances')) {
      novo.donoNumero.set(n.id, n.ambiente_id || null);
      if (!n.ambiente_id) semDono.push(['n', n.id]);
    }
    for (const r of all('SELECT ambiente_id, instance_id FROM ambiente_numeros')) {
      if (!novo.acessoNumeros.has(r.ambiente_id)) novo.acessoNumeros.set(r.ambiente_id, new Set());
      novo.acessoNumeros.get(r.ambiente_id).add(r.instance_id);
    }
    for (const p of all('SELECT id, ambiente_id FROM ig_perfis')) {
      novo.donoPerfil.set(p.id, p.ambiente_id || null);
      if (!p.ambiente_id) semDono.push(['p', p.id]);
    }
    for (const r of all('SELECT ambiente_id, perfil_id FROM ambiente_ig_perfis')) {
      if (!novo.acessoPerfis.has(r.ambiente_id)) novo.acessoPerfis.set(r.ambiente_id, new Set());
      novo.acessoPerfis.get(r.ambiente_id).add(r.perfil_id);
    }
    const salvo = Number(JSON.parse(get("SELECT data FROM integration_state WHERE name = 'ambientes'")?.data || '{}').principal) || null;
    novo.principal = salvo && novo.ambientes.has(salvo)
      ? salvo
      : [...novo.ambientes.values()].find((a) => a.role === 'admin' && a.ativo)?.id || [...novo.ambientes.keys()][0] || null;
    // Número/perfil sem dono gravado (criado antes de haver ambientes) = do ambiente principal
    for (const [tipo, id] of semDono) (tipo === 'n' ? novo.donoNumero : novo.donoPerfil).set(id, novo.principal);
  } catch {
    // Banco ainda sem as tabelas de ambientes (antes da migração 029): tudo como antes, sem ambientes
    cache = vazio();
    geracaoCache = null;
    return cache;
  }
  cache = novo;
  geracaoCache = g;
  return cache;
}
export const recarregarAmbientes = () => carregar(true);

export const ambientePrincipal = () => carregar().principal;
export const ambienteParaGravar = () => ambienteAtual() ?? ambientePrincipal();
export const dadosDoAmbiente = (id) => carregar().ambientes.get(Number(id)) || null;
export const ambienteDoUsuario = (userId) => carregar().porUsuario.get(Number(userId)) || null;
export const donoDoNumero = (instanciaId) => carregar().donoNumero.get(Number(instanciaId)) ?? null;
export const donoDoPerfil = (perfilId) => carregar().donoPerfil.get(Number(perfilId)) ?? null;
export const nomeDoAmbiente = (id) => {
  const a = dadosDoAmbiente(id);
  return a ? a.usuario || a.nome : null;
};

/** Ambientes que existem (ativos primeiro). incluirArquivados=false esconde os de quem saiu. */
export function listarAmbientes({ incluirArquivados = false } = {}) {
  return [...carregar().ambientes.values()]
    .filter((a) => incluirArquivados || !a.arquivado_em)
    .map((a) => ({ id: a.id, user_id: a.user_id, nome: a.usuario || a.nome, arquivado: Boolean(a.arquivado_em), principal: a.id === cache.principal }));
}

/** Números que o ambiente usa: os dele (dono) e, com acesso=true, também os que outros ambientes liberaram */
export function numerosDoAmbiente(ambienteId, { acesso = true } = {}) {
  const c = carregar();
  const id = Number(ambienteId);
  const lista = new Set();
  for (const [n, dono] of c.donoNumero) if (dono === id) lista.add(n);
  if (acesso) for (const n of c.acessoNumeros.get(id) || []) lista.add(n);
  return [...lista].sort((a, b) => a - b);
}

/** Perfis do Instagram que o ambiente usa (dono + acesso liberado) */
export function perfisDoAmbiente(ambienteId, { acesso = true } = {}) {
  const c = carregar();
  const id = Number(ambienteId);
  const lista = new Set();
  for (const [p, dono] of c.donoPerfil) if (dono === id) lista.add(p);
  if (acesso) for (const p of c.acessoPerfis.get(id) || []) lista.add(p);
  return [...lista].sort((a, b) => a - b);
}

/** Ambientes que o contexto atual enxerga (um, ou vários na visão "Todos") */
function idsDoContexto() {
  const ctx = als.getStore();
  if (!ctx) return null;
  if (ctx.escopo) return ctx.escopo;
  return ctx.ambienteId ? new Set([ctx.ambienteId]) : new Set();
}

/** O número pode ser usado (lido/atendido por humano) no contexto atual? Sem contexto: sim. */
export function numeroNoContexto(instanciaId) {
  const ids = idsDoContexto();
  if (!ids) return true;
  const n = Number(instanciaId);
  const c = emCache();
  for (const a of ids) {
    if (c.donoNumero.get(n) === a) return true;
    if (c.acessoNumeros.get(a)?.has(n)) return true;
  }
  return false;
}

/** Perfil do Instagram pode ser usado no contexto atual? */
export function perfilNoContexto(perfilId) {
  const ids = idsDoContexto();
  if (!ids) return true;
  const p = Number(perfilId);
  const c = emCache();
  for (const a of ids) {
    if (c.donoPerfil.get(p) === a) return true;
    if (c.acessoPerfis.get(a)?.has(p)) return true;
  }
  return false;
}

// ------------------------------------------------------------------ funções SQL

// amb_ok(ambiente_id): 1 se a linha é do ambiente atual (ou de um dos ambientes do escopo); sem contexto, sempre 1
// (linha sem ambiente = do ambiente principal)
registrarFuncaoSql('amb_ok', (x) => {
  const ctx = als.getStore();
  if (!ctx) return 1;
  const id = x === null || x === undefined ? emCache().principal : Number(x);
  if (ctx.escopo) return ctx.escopo.has(id) ? 1 : 0;
  return id !== null && id === ctx.ambienteId ? 1 : 0;
});
// amb(): ambiente atual (NULL sem contexto)
registrarFuncaoSql('amb', () => als.getStore()?.ambienteId ?? null);
// num_ok(instance_id): o número é do ambiente atual ou tem acesso liberado (sem contexto: 1)
registrarFuncaoSql('num_ok', (x) => (x === null || x === undefined ? (als.getStore() ? 0 : 1) : numeroNoContexto(x) ? 1 : 0));
// num_dono(instance_id): o número é do ambiente atual (dono). Usado pela IA (sem contexto: 1)
registrarFuncaoSql('num_dono', (x) => {
  const ctx = als.getStore();
  if (!ctx) return 1;
  if (x === null || x === undefined) return 0;
  const dono = emCache().donoNumero.get(Number(x)) ?? null;
  return ctx.escopo ? (ctx.escopo.has(dono) ? 1 : 0) : dono === ctx.ambienteId ? 1 : 0;
});
// perfil_ok(perfil_id): perfil do Instagram do ambiente atual ou com acesso liberado (sem contexto: 1)
registrarFuncaoSql('perfil_ok', (x) => (x === null || x === undefined ? (als.getStore() ? 0 : 1) : perfilNoContexto(x) ? 1 : 0));

// ------------------------------------------------------------------ rotinas em segundo plano

/** Um valor em memória para cada ambiente (tarefa em andamento, última revisão...). Lê/grava no ambiente atual. */
export function estadoPorAmbiente(inicial) {
  const mapa = new Map();
  const chave = () => ambienteAtual() || 0;
  return {
    get: () => {
      if (!mapa.has(chave())) mapa.set(chave(), typeof inicial === 'function' ? inicial() : inicial);
      return mapa.get(chave());
    },
    set: (v) => { mapa.set(chave(), v); return v; },
    limpar: () => mapa.clear(),
  };
}

/** Roda fn em cada ambiente ativo (um depois do outro). Erro num ambiente não para os outros. */
export async function paraCadaAmbiente(fn, { incluirArquivados = false } = {}) {
  const ids = listarAmbientes({ incluirArquivados }).map((a) => a.id);
  if (!ids.length) return [await fn(null)];
  const resultados = [];
  for (const id of ids) {
    try {
      resultados.push(await noAmbiente(id, () => fn(id)));
    } catch (err) {
      console.error(`[ambiente #${id}] ${err.message}`);
    }
  }
  return resultados;
}

/** Versão síncrona de paraCadaAmbiente (para rotinas sem await) */
export function paraCadaAmbienteSync(fn, { incluirArquivados = false } = {}) {
  const ids = listarAmbientes({ incluirArquivados }).map((a) => a.id);
  if (!ids.length) return [fn(null)];
  return ids.map((id) => {
    try { return noAmbiente(id, () => fn(id)); } catch (err) { console.error(`[ambiente #${id}] ${err.message}`); return null; }
  });
}

/** Registro de ações fora do próprio ambiente e de administração (aparece em Administração → Registro) */
export function auditar({ userId = als.getStore()?.userId ?? null, ambienteId = ambienteAtual(), acao, detalhe = null }) {
  try {
    run('INSERT INTO ambiente_auditoria (user_id, ambiente_id, acao, detalhe) VALUES (?, ?, ?, ?)', [
      userId, ambienteId, String(acao).slice(0, 120), detalhe == null ? null : (typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe)).slice(0, 2000),
    ]);
  } catch { /* banco antigo, sem a tabela */ }
}
