import { get } from '../../db.js';
import { idValido } from '../../util.js';
import { noAmbiente, dadosDoAmbiente, auditar } from '../../ambiente.js';
import {
  resolverPermissoes, permissoesNoAmbiente, garantirAmbienteDoUsuario, cargoDe, ehAdm,
} from './permissoes.js';

export { exigirPermissao, TELAS_COM_LEADS } from './permissoes.js';

// Ambiente que a tela pediu: cabeçalho X-Ambiente (cada aba guarda o seu), ?amb= (tempo real, links) ou o último usado
function ambientePedido(req) {
  return idValido(req.get?.('x-ambiente')) || idValido(req.query?.amb) || idValido(req.session?.ambienteId) || null;
}

// Exige usuário logado e ativo. Disponibiliza req.user (com as permissões efetivas NO AMBIENTE ATIVO em
// req.user.permissoesEfetivas) e req.ambiente ({ id, meu, proprio }). Tudo o que a rota fizer roda dentro do ambiente
// ativo (as consultas só enxergam os dados dele).
export function exigirLogin(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) return res.status(401).json({ erro: 'Faça login para continuar' });
  const user = get('SELECT id, name, email, role, cargo, active, photo_at, permissoes FROM users WHERE id = ?', [userId]);
  if (!user || !user.active) {
    req.session.destroy(() => {});
    return res.status(401).json({ erro: 'Sessão inválida, faça login de novo' });
  }
  user.cargo = cargoDe(user);
  const meu = garantirAmbienteDoUsuario(user);
  let ativo = meu;
  let permissoes = resolverPermissoes(user);
  const pedido = ambientePedido(req);
  if (pedido && pedido !== meu) {
    const p = permissoesNoAmbiente(user, pedido);
    if (p) {
      ativo = pedido;
      permissoes = p;
    }
  }
  // ADM sem ambiente próprio (banco antigo) cai no pedido ou fica sem ambiente (sem filtro)
  user.permissoesEfetivas = permissoes;
  req.user = user;
  req.ambiente = { id: ativo, meu, proprio: ativo === meu, arquivado: Boolean(ativo && dadosDoAmbiente(ativo)?.arquivado_em) };
  if (req.session && pedido && req.session.ambienteId !== ativo) {
    // Entrou no ambiente de outra pessoa: fica registrado (auditoria da Administração)
    if (ativo !== meu && req.session.ambienteId !== ativo) auditar({ userId: user.id, ambienteId: ativo, acao: 'abriu_ambiente' });
    req.session.ambienteId = ativo;
  }
  if (!ativo) return next();
  return noAmbiente(ativo, () => next(), { userId: user.id, proprio: ativo === meu });
}

export function exigirAdmin(req, res, next) {
  if (!ehAdm(req.user)) return res.status(403).json({ erro: 'Apenas administradores (ADM)' });
  next();
}

/** ADM ou gerente (gestão da equipe) */
export function exigirGestor(req, res, next) {
  if (ehAdm(req.user) || req.user?.cargo === 'gerente') return next();
  return res.status(403).json({ erro: 'Apenas ADM ou gerente' });
}

/** Configurar o ambiente ativo (IA, colunas, números, Calendly...): ADM ou quem tem a permissão "configurar" nele */
export function exigirConfigAmbiente(req, res, next) {
  if (ehAdm(req.user) || req.user?.permissoesEfetivas?.configurar) {
    if (req.ambiente?.arquivado && !ehAdm(req.user)) return res.status(403).json({ erro: 'Este ambiente está arquivado' });
    return next();
  }
  return res.status(403).json({ erro: 'Você não tem permissão para configurar este ambiente. Peça a um ADM para liberar.' });
}
