// Perfis conectados, acessos guardados e o registro do que aconteceu (para a aba Conectar).
// Os acessos ficam na tabela ig_credenciais, que nunca aparece na tela nem nas consultas da assistente:
//   'login:<perfil>' = sessão do Instagram (Direct) · 'usuario' e 'pagina:<id>' = token da Meta (estatísticas)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { get, all, run, agora } from '../../db.js';
import { lerJson } from '../../events.js';
import { emitir } from '../../tempoReal.js';
import { ErroHttp } from '../../util.js';
import { lerConfig } from './config.js';

// ------------------------------------------------------------------ acessos

export function lerCredencial(chave) {
  return get('SELECT * FROM ig_credenciais WHERE chave = ?', [chave]);
}

export function salvarCredencial(chave, token, conta = null) {
  run(
    `INSERT INTO ig_credenciais (chave, token, conta_meta, atualizado_em) VALUES (?, ?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET token = excluded.token, conta_meta = excluded.conta_meta, atualizado_em = excluded.atualizado_em`,
    [chave, token, conta, agora()]
  );
}

export function apagarCredencial(chave) {
  run('DELETE FROM ig_credenciais WHERE chave = ?', [chave]);
}

export const tokenUsuario = () => lerCredencial('usuario')?.token || null;

/** Token da Página ligada ao perfil: é com ele que se leem as estatísticas (null = estatísticas não ligadas) */
export const tokenDaPagina = (perfil) => (perfil?.page_id && lerCredencial(`pagina:${perfil.page_id}`)?.token) || null;

export function tokenDoPerfil(perfil) {
  const t = tokenDaPagina(perfil);
  if (!t) throw new ErroHttp(409, `As estatísticas do @${perfil.username} não estão ligadas. Ligue em Instagram → Conectar.`);
  return t;
}

// ------------------------------------------------------------------ perfis

export const perfisAtivos = () => all('SELECT * FROM ig_perfis WHERE ativo = 1 AND perfil_ok(id) ORDER BY id');

export function obterPerfil(id) {
  const p = get('SELECT * FROM ig_perfis WHERE id = ?', [id]);
  if (!p) throw new ErroHttp(404, 'Perfil não encontrado');
  return p;
}

export function atualizarPerfil(id, campos) {
  const chaves = Object.keys(campos);
  if (!chaves.length) return;
  run(`UPDATE ig_perfis SET ${chaves.map((k) => `${k} = ?`).join(', ')}, atualizado_em = ? WHERE id = ?`, [...chaves.map((k) => campos[k]), agora(), id]);
}

export function configDoPerfil(perfil) {
  return lerJson(perfil?.config, {}) || {};
}

/** Ajustes que valem para a Alice neste perfil: os dele, se tiver, por cima dos gerais */
export const ajustesDaAlice = (perfil) => ({ ...lerConfig(), ...(configDoPerfil(perfil).alice || {}) });

/** Pausa um perfil depois de bater no limite de chamadas da Meta (os relógios pulam ele até lá) */
function pausarPerfil(id, minutos = 60) {
  atualizarPerfil(id, { pausado_ate: new Date(Date.now() + minutos * 60000).toISOString() });
}

export const perfilPausado = (p) => Boolean(p?.pausado_ate && p.pausado_ate > agora());

/** Perfil para a tela (sem nada sigiloso) */
export function perfilPublico(p) {
  const { pk, utm_contem } = configDoPerfil(p);
  return {
    id: p.id, username: p.username, nome: p.nome, foto: Boolean(p.foto_local), seguidores: p.seguidores,
    alice_ativa: Boolean(p.alice_ativa), estatisticas: Boolean(tokenDaPagina(p)), sync_conta_em: p.sync_conta_em,
    ultimo_erro: p.ultimo_erro, ultimo_erro_em: p.ultimo_erro_em, config: { pk, utm_contem },
  };
}

/** Arquivo local da foto do perfil (ou null) */
export function arquivoFotoPerfil(id) {
  const foto = obterPerfil(id).foto_local;
  const caminho = foto && path.join(config.filesDir, foto);
  return caminho && fs.existsSync(caminho) ? caminho : null;
}

// ------------------------------------------------------------------ registro

const MAX_REGISTRO = 3000;
let contadorLimpeza = 0;

export function registrar(perfilId, tipo, detalhe = null) {
  run('INSERT INTO ig_registro (perfil_id, tipo, detalhe) VALUES (?, ?, ?)', [perfilId || null, tipo, detalhe ? String(detalhe).slice(0, 1000) : null]);
  if (++contadorLimpeza % 200 === 0) {
    run('DELETE FROM ig_registro WHERE id NOT IN (SELECT id FROM ig_registro ORDER BY id DESC LIMIT ?)', [MAX_REGISTRO]);
  }
}

/** Erro numa sincronização: guarda no perfil (aparece na tela) e pausa se for limite da Meta */
export function registrarErro(perfilId, onde, err) {
  const texto = `${onde}: ${err?.message || err}`.slice(0, 500);
  if (perfilId) {
    atualizarPerfil(perfilId, { ultimo_erro: texto, ultimo_erro_em: agora() });
    if (err?.limite) pausarPerfil(perfilId, 60);
  }
  registrar(perfilId, 'erro', texto);
  console.error(`[instagram] ${texto}`);
  emitir('instagram', { perfil: perfilId, erro: true });
}

export function limparErro(perfilId) {
  run('UPDATE ig_perfis SET ultimo_erro = NULL, ultimo_erro_em = NULL WHERE id = ? AND ultimo_erro IS NOT NULL', [perfilId]);
}

export function ultimosRegistros(limite = 60) {
  return all(
    `SELECT r.id, r.tipo, r.detalhe, r.criado_em, p.username FROM ig_registro r LEFT JOIN ig_perfis p ON p.id = r.perfil_id
      ORDER BY r.id DESC LIMIT ?`,
    [limite]
  );
}
