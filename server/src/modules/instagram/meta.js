// Estatísticas pela API oficial da Meta (opcional). O Direct não passa por aqui.
// Basta um token: o de "usuário do sistema" do Gerenciador de Negócios, que não vence. O CRM acha sozinho a Página de cada
// perfil conectado (pelo @) e guarda o acesso dela, usado nas métricas, publicações, comentários e anúncios.
import path from 'node:path';
import { get, all } from '../../db.js';
import { config } from '../../config.js';
import { emitir } from '../../tempoReal.js';
import { ErroHttp } from '../../util.js';
import { PASTA } from './config.js';
import { chamar, paginar, baixarArquivo } from './graph.js';
import {
  lerCredencial, salvarCredencial, apagarCredencial, tokenUsuario, tokenDaPagina, tokenDoPerfil, obterPerfil, atualizarPerfil,
  registrar, registrarErro,
} from './perfis.js';

/** Confere o token na Meta, guarda e liga as estatísticas dos perfis conectados. Devolve os ids ligados agora. */
export async function guardarToken(bruto) {
  const token = String(bruto ?? '').replace(/\s+/g, '');
  if (!/^EA[A-Za-z0-9]{20,}$/.test(token)) throw new ErroHttp(400, 'Isso não parece um token de acesso da Meta (começa com EA…)');
  let conta;
  try {
    conta = await chamar('me', { token, params: { fields: 'name' } });
  } catch (err) {
    throw new ErroHttp(400, `A Meta não aceitou este token: ${err.message}`);
  }
  salvarCredencial('usuario', token, conta.name || null);
  registrar(null, 'conexao', `Token das estatísticas salvo (${conta.name || 'conta da Meta'})`);
  return ligarEstatisticas();
}

export function removerToken() {
  apagarCredencial('usuario');
  for (const p of all('SELECT page_id FROM ig_perfis WHERE page_id IS NOT NULL')) apagarCredencial(`pagina:${p.page_id}`);
  registrar(null, 'conexao', 'Token das estatísticas removido (o que já foi guardado continua no CRM)');
  emitir('instagram', { perfis: true });
}

/** Situação para a tela (sem o token) */
export function situacao() {
  const c = lerCredencial('usuario');
  return { ligado: Boolean(c), conta: c?.conta_meta || null };
}

/**
 * Liga cada perfil conectado à Página dele na Meta (mesmo @) e renova o acesso guardado. Roda ao conectar um perfil,
 * ao salvar o token e uma vez por dia. Devolve os ids dos perfis que estavam sem estatísticas e agora têm.
 */
export async function ligarEstatisticas() {
  const token = tokenUsuario();
  const perfis = all('SELECT * FROM ig_perfis WHERE ativo = 1');
  if (!token || !perfis.length) return [];
  let paginas;
  try {
    paginas = await paginar('me/accounts', { token, params: { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: 100 } }, { max: 500 });
  } catch (err) {
    registrarErro(null, 'Estatísticas', err);
    return [];
  }
  const novos = [];
  for (const perfil of perfis) {
    const pagina = paginas.find((x) => {
      const ig = x.instagram_business_account;
      return ig && x.access_token && (ig.id === perfil.ig_id || ig.username?.toLowerCase() === perfil.username?.toLowerCase());
    });
    if (!pagina) continue;
    const igId = pagina.instagram_business_account.id;
    if (get('SELECT 1 AS ok FROM ig_perfis WHERE ig_id = ? AND id <> ?', [igId, perfil.id])) {
      registrar(perfil.id, 'aviso', `As estatísticas do @${perfil.username} já estão ligadas a um perfil antigo do CRM`);
      continue;
    }
    if (!tokenDaPagina(perfil)) novos.push(perfil.id);
    salvarCredencial(`pagina:${pagina.id}`, pagina.access_token, pagina.name);
    atualizarPerfil(perfil.id, { ig_id: igId, page_id: pagina.id, page_nome: pagina.name });
  }
  if (novos.length) {
    registrar(null, 'conexao', `Estatísticas ligadas: ${novos.map((id) => `@${obterPerfil(id).username}`).join(', ')}`);
    emitir('instagram', { perfis: true });
  }
  return novos;
}

/** Busca os dados do perfil na Meta e guarda (foto baixada para não depender do link que expira) */
export async function atualizarDadosDoPerfil(perfilId) {
  const p = obterPerfil(perfilId);
  const d = await chamar(p.ig_id, { token: tokenDoPerfil(p), params: { fields: 'username,name,profile_picture_url,biography,website,followers_count,follows_count,media_count' } });
  const campos = {
    nome: d.name || p.nome, biografia: d.biography ?? p.biografia, site: d.website ?? p.site,
    seguidores: d.followers_count ?? p.seguidores, seguindo: d.follows_count ?? p.seguindo, publicacoes: d.media_count ?? p.publicacoes,
    foto_url: d.profile_picture_url || p.foto_url,
  };
  if (d.profile_picture_url && d.profile_picture_url !== p.foto_url) {
    try {
      const r = await baixarArquivo(d.profile_picture_url, path.join(PASTA(), 'perfis', `perfil-${p.id}`), { maxBytes: 5 * 1024 * 1024 });
      campos.foto_local = path.relative(config.filesDir, r.caminho);
    } catch { /* fica sem a foto local */ }
  }
  atualizarPerfil(perfilId, campos);
  return obterPerfil(perfilId);
}
