// Arquivos dos comentários da equipe no kanban de grupos (PDF, TXT, planilha, imagem...): qualquer tipo, só no CRM.
// A tela manda o arquivo primeiro (fica "solto", sem comentário) e depois publica o comentário com os ids.
// Ficam em FILES_DIR/grupos/AAAA-MM/<id aleatório>.<ext>; o nome original fica no banco e volta no download.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { all, get, run } from '../../db.js';
import { config } from '../../config.js';
import { ErroHttp, idValido } from '../../util.js';
import { receberCorpo } from '../../upload.js';

export const MAX_POR_COMENTARIO = 10;
const absoluto = (rel) => path.join(config.filesDir, rel);
const publico = (a) => ({ id: a.id, nome: a.nome, mime: a.mime, tamanho: a.tamanho });

/** Apaga os arquivos do disco (chamar depois de apagar no banco) */
export function apagarDoDisco(anexos) {
  for (const a of anexos) {
    try { fs.rmSync(absoluto(a.caminho), { force: true }); } catch (err) { console.error('[grupos] arquivo do comentário não foi apagado:', err.message); }
  }
}

// Enviados que nunca viraram comentário (a pessoa fechou a tela no meio)
function limparAbandonados() {
  const velhos = all("SELECT id, caminho FROM wa_grupo_anexos WHERE comentario_id IS NULL AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')");
  for (const a of velhos) run('DELETE FROM wa_grupo_anexos WHERE id = ?', [a.id]);
  apagarDoDisco(velhos);
}

/** Corpo do pedido = o próprio arquivo; ?nome=&mime= */
export async function receberAnexo(req, userId) {
  limparAbandonados();
  // Sem pastas nem caracteres de controle no nome
  const nome = String(req.query.nome || '').split(/[\\/]/).pop().replace(/\p{Cc}/gu, '').trim().slice(0, 200) || 'arquivo';
  const mime = String(req.query.mime || 'application/octet-stream').slice(0, 120);
  const pasta = path.join('grupos', new Date().toISOString().slice(0, 7));
  fs.mkdirSync(absoluto(pasta), { recursive: true });
  const ext = path.extname(nome).toLowerCase();
  const rel = path.join(pasta, `${crypto.randomUUID()}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ''}`);
  const max = config.whatsapp.envioMaxMb;
  const tamanho = await receberCorpo(req, absoluto(rel), { max: max * 1024 * 1024, mensagem: `Arquivo grande demais (máximo ${max} MB)` });
  const id = Number(run('INSERT INTO wa_grupo_anexos (user_id, nome, mime, caminho, tamanho) VALUES (?, ?, ?, ?, ?)', [userId, nome, mime, rel, tamanho]).lastInsertRowid);
  return { id, nome, mime, tamanho };
}

/** Confere os ids mandados com o comentário: só arquivos que a própria pessoa enviou e ainda não usou */
export function anexosSoltos(ids, userId) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(idValido).filter(Boolean))];
  if (lista.length > MAX_POR_COMENTARIO) throw new ErroHttp(400, `Cada comentário pode ter no máximo ${MAX_POR_COMENTARIO} arquivos`);
  for (const id of lista) {
    if (!get('SELECT id FROM wa_grupo_anexos WHERE id = ? AND user_id = ? AND comentario_id IS NULL', [id, userId])) {
      throw new ErroHttp(400, 'Um dos arquivos não está mais disponível. Anexe de novo');
    }
  }
  return lista;
}

export function ligarAoComentario(ids, comentarioId) {
  for (const id of ids) run('UPDATE wa_grupo_anexos SET comentario_id = ? WHERE id = ?', [comentarioId, id]);
}

export const anexosDoComentario = (comentarioId) => all('SELECT * FROM wa_grupo_anexos WHERE comentario_id = ? ORDER BY id', [comentarioId]);

/** Map comentario_id → [{ id, nome, mime, tamanho }] de um grupo */
export function anexosDoGrupo(jid) {
  const porComentario = new Map();
  for (const a of all('SELECT a.* FROM wa_grupo_anexos a JOIN wa_grupo_comentarios c ON c.id = a.comentario_id WHERE c.jid = ? ORDER BY a.id', [jid])) {
    if (!porComentario.has(a.comentario_id)) porComentario.set(a.comentario_id, []);
    porComentario.get(a.comentario_id).push(publico(a));
  }
  return porComentario;
}

/** Anexo já publicado num comentário, com o grupo dele (quem tem o grupo pode baixar) */
export function anexoPublicado(id) {
  const a = id && get('SELECT a.*, c.jid FROM wa_grupo_anexos a JOIN wa_grupo_comentarios c ON c.id = a.comentario_id WHERE a.id = ?', [id]);
  if (!a) throw new ErroHttp(404, 'Arquivo não encontrado');
  return a;
}

export function caminhoDoAnexo(a) {
  const caminho = absoluto(a.caminho);
  if (!fs.existsSync(caminho)) throw new ErroHttp(404, 'O arquivo não está mais no servidor');
  return caminho;
}
