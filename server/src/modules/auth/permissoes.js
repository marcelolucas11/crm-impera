// Permissões por funcionário. O administrador libera, para cada pessoa da equipe, quais telas e funções do CRM ela usa
// (Equipe e integrações → Permissões). Administrador sempre pode tudo.
//
// Padrão: o que a equipe já usava antes das permissões continua liberado (kanban, WhatsApp, disparos, IA, estatísticas);
// as partes novas (Instagram) nascem fechadas e só o administrador libera.
// O servidor confere em cada rota: esconder o botão na tela é só conforto, quem decide é o servidor.
import { get, all, run } from '../../db.js';
import { lerJson } from '../../events.js';
import { ambienteDoUsuario, dadosDoAmbiente, listarAmbientes, recarregarAmbientes, ambientePrincipal } from '../../ambiente.js';

export const PERMISSOES = [
  // telas
  { chave: 'kanban', grupo: 'telas', padrao: true },
  { chave: 'whatsapp', grupo: 'telas', padrao: true },
  { chave: 'instagram', grupo: 'telas', padrao: false },
  { chave: 'instagram_desempenho', grupo: 'telas', padrao: false },
  { chave: 'instagram_comentarios', grupo: 'telas', padrao: false },
  { chave: 'disparos', grupo: 'telas', padrao: true },
  { chave: 'ia', grupo: 'telas', padrao: true },
  { chave: 'agente', grupo: 'telas', padrao: true },
  { chave: 'estatisticas', grupo: 'telas', padrao: true },
  { chave: 'logs', grupo: 'telas', padrao: false },
  // funções
  { chave: 'leads_editar', grupo: 'funcoes', padrao: true },
  { chave: 'leads_excluir', grupo: 'funcoes', padrao: false },
  { chave: 'whatsapp_enviar', grupo: 'funcoes', padrao: true },
  { chave: 'whatsapp_apagar', grupo: 'funcoes', padrao: false },
  { chave: 'instagram_responder', grupo: 'funcoes', padrao: false },
  { chave: 'disparos_enviar', grupo: 'funcoes', padrao: true },
  // Configurar o ambiente: Alice SDR, playbook, colunas do kanban, números de WhatsApp, Calendly, follow-up, organizador
  { chave: 'configurar', grupo: 'funcoes', padrao: true },
];
const CHAVES = new Set(PERMISSOES.map((p) => p.chave));

// Telas que mostram leads (cartão, ficha, conversa). Quem não tem NENHUMA delas não lê leads, nem chamando a API direto
// pelo F12; quem tem alguma lê a ficha como sempre.
export const TELAS_COM_LEADS = ['kanban', 'whatsapp', 'instagram', 'instagram_comentarios', 'disparos', 'ia'];

/** Permissões efetivas de um usuário ({ chave: true|false } com todas as chaves). Administrador = tudo liberado. */
export function resolverPermissoes(user) {
  const admin = user?.role === 'admin';
  const salvas = lerJson(user?.permissoes, {}) || {};
  const r = {};
  for (const p of PERMISSOES) r[p.chave] = admin ? true : typeof salvas[p.chave] === 'boolean' ? salvas[p.chave] : p.padrao;
  return r;
}

// ------------------------------------------------------------------ cargos e ambientes
// ADM (role 'admin'): tudo, em todos os ambientes. Gerente: o ADM escolhe quais ambientes ele vê e as permissões em cada
// um; pode criar funcionários e dar a eles acessos (nunca além do que ele mesmo tem). Funcionário: o próprio ambiente e
// o que ADM ou gerente liberar.
export const CARGOS = ['adm', 'gerente', 'funcionario'];
export const cargoDe = (user) => (user?.role === 'admin' ? 'adm' : user?.cargo === 'gerente' ? 'gerente' : 'funcionario');
export const ehAdm = (user) => user?.role === 'admin';

/** Ambiente da pessoa (cria na hora se ainda não existir: usuário novo) */
export function garantirAmbienteDoUsuario(user) {
  if (!user?.id) return null;
  const existente = ambienteDoUsuario(user.id);
  if (existente) return existente;
  try {
    if (!get('SELECT 1 FROM ambientes LIMIT 1') && !get("SELECT 1 FROM schema_migrations WHERE name = '029_ambientes.sql'")) return null;
    const ja = get('SELECT id FROM ambientes WHERE user_id = ?', [user.id]);
    if (ja) { recarregarAmbientes(); return ja.id; }
    const id = Number(run("INSERT INTO ambientes (user_id, nome, origem) VALUES (?, ?, 'vazio')", [user.id, user.name || 'Ambiente']).lastInsertRowid);
    recarregarAmbientes();
    // Colunas padrão do kanban (as do modelo base) para o ambiente não nascer sem etapas
    import('../ambientes/modelo.js').then((m) => m.garantirEtapas(id)).catch((err) => console.error('[ambientes] colunas do ambiente novo:', err.message));
    return id;
  } catch {
    return null; // banco antes da migração 029
  }
}

/**
 * Permissões da pessoa num ambiente: { chave: true|false } ou null (sem acesso).
 *  - ADM: tudo, em qualquer ambiente;
 *  - o próprio ambiente: as permissões dela (users.permissoes);
 *  - ambiente de outra pessoa: o que foi concedido em ambiente_acessos (o que não foi marcado fica fechado).
 */
export function permissoesNoAmbiente(user, ambienteId) {
  const amb = Number(ambienteId);
  if (!user || !amb || !dadosDoAmbiente(amb)) return null;
  if (ehAdm(user)) return Object.fromEntries(PERMISSOES.map((p) => [p.chave, true]));
  if (ambienteDoUsuario(user.id) === amb) return resolverPermissoes(user);
  const r = get('SELECT permissoes FROM ambiente_acessos WHERE ambiente_id = ? AND user_id = ?', [amb, user.id]);
  if (!r) return null;
  const salvas = lerJson(r.permissoes, {}) || {};
  return Object.fromEntries(PERMISSOES.map((p) => [p.chave, salvas[p.chave] === true]));
}

/** Ambientes que a pessoa pode abrir (o dela primeiro). Cada um com as permissões nele. */
export function ambientesDoUsuario(user) {
  const meu = ambienteDoUsuario(user?.id);
  const lista = [];
  for (const a of listarAmbientes({ incluirArquivados: ehAdm(user) })) {
    const p = permissoesNoAmbiente(user, a.id);
    if (p) lista.push({ ...a, meu: a.id === meu, permissoes: p });
  }
  return lista.sort((x, y) => (y.meu - x.meu) || (y.principal - x.principal) || x.nome.localeCompare(y.nome, 'pt-BR'));
}

export const ambientePadraoDoSistema = () => ambientePrincipal();

/** Limpa o que veio da tela: só chaves conhecidas e valores verdadeiro/falso */
export function validarPermissoes(entrada) {
  const limpo = {};
  for (const [k, v] of Object.entries(entrada && typeof entrada === 'object' ? entrada : {})) {
    if (CHAVES.has(k)) limpo[k] = Boolean(v);
  }
  return limpo;
}

/** O usuário (objeto com role/permissoes, ou id) tem esta permissão? */
export function temPermissao(userOuId, chave) {
  const user = typeof userOuId === 'object' && userOuId
    ? userOuId
    : get('SELECT id, role, permissoes, active FROM users WHERE id = ?', [Number(userOuId)]);
  if (!user || user.active === 0) return false;
  if (user.role === 'admin') return true;
  const efetivas = user.permissoesEfetivas || resolverPermissoes(user);
  return Boolean(efetivas[chave]);
}

/** Middleware: passa se o usuário tiver ALGUMA das permissões indicadas (depois de exigirLogin) */
export function exigirPermissao(...chaves) {
  return (req, res, next) => {
    if (req.user?.role === 'admin') return next();
    const efetivas = req.user?.permissoesEfetivas || resolverPermissoes(req.user);
    if (chaves.some((c) => efetivas[c])) return next();
    return res.status(403).json({ erro: 'Você não tem permissão para esta parte do CRM. Peça a um administrador para liberar em Equipe e integrações → Permissões.' });
  };
}
