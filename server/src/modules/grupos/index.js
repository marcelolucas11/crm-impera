// Kanban de grupos do WhatsApp (tela WhatsApp → botão "Grupos"): organiza os grupos de clientes em colunas criadas
// pela equipe, com tags coloridas e comentários que todos veem.
//
// Todo grupo do WhatsApp aparece sozinho na coluna fixa "Novos grupos" (coluna_id = null) até alguém arrastar para
// uma coluna. Grupo que não é de cliente pode ser ocultado (volta com "Mostrar ocultos"). Nada aqui mexe no WhatsApp:
// colunas, tags e comentários ficam só no CRM.
// Exige a permissão de ver o WhatsApp. Toda mudança avisa as telas abertas (evento "grupos").
import { Router } from 'express';
import { all, get, run, tx, agora } from '../../db.js';
import { exigirLogin, exigirPermissao } from '../auth/middleware.js';
import { ErroHttp, idValido, criarRota } from '../../util.js';
import { emitir } from '../../tempoReal.js';
import { memoizar } from '../../cache.js';
import { resumoPorJid } from '../whatsapp/conversas.js';
import { telefoneDoJid } from '../whatsapp/ligacao.js';

const rota = criarRota('grupos');
const JID_GRUPO = /^[\w.-]+@g\.us$/;
const COR = /^#[0-9a-f]{6}$/i;
export const COR_PADRAO = '#d7b870';

const avisar = (dados = {}) => emitir('grupos', { mudou: true, ...dados });

function jidValido(jid) {
  const j = String(jid || '').trim();
  if (!JID_GRUPO.test(j)) throw new ErroHttp(400, 'Grupo inválido');
  return j;
}
function nomeValido(nome, max = 40) {
  const n = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!n) throw new ErroHttp(400, 'Escreva o nome');
  if (n.length > max) throw new ErroHttp(400, `O nome pode ter no máximo ${max} caracteres`);
  return n;
}
const corValida = (cor, padrao = COR_PADRAO) => (COR.test(String(cor || '')) ? String(cor).toLowerCase() : padrao);
const colunaExiste = (id) => Boolean(get('SELECT id FROM wa_grupo_colunas WHERE id = ?', [id]));

// Linha do grupo no kanban (cria na primeira vez que alguém mexe nele)
function garantirCard(jid) {
  run('INSERT INTO wa_grupo_cards (jid, coluna_id, posicao) VALUES (?, NULL, 0) ON CONFLICT(jid) DO NOTHING', [jid]);
}

// ------------------------------------------------------------------ leitura

// Última mensagem de cada grupo (prévia no cartão), guardada até chegar mensagem nova
const ultimas = () => memoizar('grupos|ultimas', ['wa_messages'], 5 * 60000, () => new Map());
function ultimaMensagem(jid, contatos) {
  const cache = ultimas();
  if (!cache.has(jid)) {
    cache.set(jid, get(
      `SELECT body, legenda, type, from_me, deleted_at, participant_name, participant_jid FROM wa_messages
        WHERE chat_jid = ? AND hidden_at IS NULL ORDER BY timestamp DESC, id DESC LIMIT 1`,
      [jid]
    ));
  }
  const m = cache.get(jid);
  if (!m) return null;
  const autor = m.from_me ? null : m.participant_name || contatos.get(m.participant_jid) || telefoneDoJid(m.participant_jid) || null;
  return {
    texto: m.deleted_at ? null : (m.body || m.legenda || '').slice(0, 160),
    tipo: m.type,
    minha: Boolean(m.from_me),
    apagada: Boolean(m.deleted_at),
    autor,
  };
}

/** Tudo o que a tela do kanban precisa: colunas, cartões (todos os grupos) e tags */
export function montarKanban() {
  const colunas = all('SELECT id, nome, cor, posicao FROM wa_grupo_colunas ORDER BY posicao, id');
  const tags = all('SELECT id, nome, cor FROM wa_grupo_tags ORDER BY nome COLLATE NOCASE');

  // Grupos conhecidos: com mensagens no CRM ou guardados como conversa de grupo
  const porJid = new Map();
  for (const r of resumoPorJid(null)) {
    if (r.chat_jid.endsWith('@g.us')) porJid.set(r.chat_jid, { ultima_em: r.ultima_em, nao_lidas: r.nao_lidas || 0 });
  }
  const chats = new Map(all("SELECT jid, name, archived FROM wa_chats WHERE is_group = 1 OR jid LIKE '%@g.us'").map((c) => [c.jid, c]));
  for (const jid of chats.keys()) if (!porJid.has(jid)) porJid.set(jid, { ultima_em: null, nao_lidas: 0 });
  const cards = new Map(all('SELECT jid, coluna_id, posicao, oculto FROM wa_grupo_cards').map((c) => [c.jid, c]));
  for (const jid of cards.keys()) if (!porJid.has(jid)) porJid.set(jid, { ultima_em: null, nao_lidas: 0 });

  const tagsPorJid = new Map();
  for (const t of all('SELECT jid, tag_id FROM wa_grupo_card_tags')) {
    if (!tagsPorJid.has(t.jid)) tagsPorJid.set(t.jid, []);
    tagsPorJid.get(t.jid).push(t.tag_id);
  }
  const comentarios = new Map(all(
    `SELECT c.jid, COUNT(*) AS n, MAX(c.id) AS ultimo_id FROM wa_grupo_comentarios c GROUP BY c.jid`
  ).map((r) => [r.jid, r]));
  const ultimosIds = [...comentarios.values()].map((r) => r.ultimo_id);
  const ultimosComentarios = new Map();
  for (let i = 0; i < ultimosIds.length; i += 500) {
    const fatia = ultimosIds.slice(i, i + 500);
    for (const c of all(
      `SELECT c.id, c.jid, c.texto, c.created_at, u.name AS autor FROM wa_grupo_comentarios c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.id IN (${fatia.map(() => '?').join(',')})`,
      fatia
    )) ultimosComentarios.set(c.jid, { autor: c.autor, texto: c.texto.slice(0, 140), em: c.created_at });
  }
  const contatos = new Map(all('SELECT jid, COALESCE(name, push_name) AS nome FROM wa_contacts WHERE name IS NOT NULL OR push_name IS NOT NULL').map((c) => [c.jid, c.nome]));
  const colunasValidas = new Set(colunas.map((c) => c.id));

  const lista = [...porJid.entries()].map(([jid, r]) => {
    const card = cards.get(jid);
    const chat = chats.get(jid);
    return {
      jid,
      chave: `g:${jid}`,
      nome: chat?.name || 'Grupo sem nome',
      coluna_id: card?.coluna_id && colunasValidas.has(card.coluna_id) ? card.coluna_id : null,
      posicao: card?.posicao ?? 0,
      oculto: Boolean(card?.oculto),
      arquivado: Boolean(chat?.archived),
      ultima_em: r.ultima_em,
      nao_lidas: r.nao_lidas,
      ultima: ultimaMensagem(jid, contatos),
      tags: tagsPorJid.get(jid) || [],
      comentarios: comentarios.get(jid)?.n || 0,
      ultimo_comentario: ultimosComentarios.get(jid) || null,
    };
  });
  // Nas colunas da equipe vale a ordem arrastada; em "Novos grupos", o grupo com mensagem mais recente primeiro
  lista.sort((a, b) => {
    if (a.coluna_id !== b.coluna_id) return (a.coluna_id ?? -1) - (b.coluna_id ?? -1);
    if (a.coluna_id === null) return String(b.ultima_em || '').localeCompare(String(a.ultima_em || ''));
    return a.posicao - b.posicao || String(b.ultima_em || '').localeCompare(String(a.ultima_em || ''));
  });
  return { colunas, cards: lista, tags };
}

// ------------------------------------------------------------------ mudanças

/** Move um grupo para a coluna (null = Novos grupos), antes do grupo indicado (ou no fim) */
export function moverGrupo(jid, colunaId, antesDe = null, userId = null) {
  const destino = colunaId === null || colunaId === undefined || colunaId === '' ? null : idValido(colunaId);
  if (destino !== null && !colunaExiste(destino)) throw new ErroHttp(404, 'Coluna não encontrada');
  tx(() => {
    garantirCard(jid);
    run('UPDATE wa_grupo_cards SET coluna_id = ?, oculto = 0, updated_at = ?, updated_by = ? WHERE jid = ?', [destino, agora(), userId, jid]);
    if (destino === null) return;
    // Renumera a coluna com o grupo na posição pedida
    const ordem = all('SELECT jid FROM wa_grupo_cards WHERE coluna_id = ? AND jid <> ? ORDER BY posicao, updated_at', [destino, jid]).map((r) => r.jid);
    const i = antesDe ? ordem.indexOf(antesDe) : -1;
    ordem.splice(i >= 0 ? i : ordem.length, 0, jid);
    ordem.forEach((j, pos) => run('UPDATE wa_grupo_cards SET posicao = ? WHERE jid = ?', [pos, j]));
  });
}

export function criarColuna(nome, cor) {
  const pos = (get('SELECT MAX(posicao) AS p FROM wa_grupo_colunas')?.p ?? -1) + 1;
  return Number(run('INSERT INTO wa_grupo_colunas (nome, cor, posicao) VALUES (?, ?, ?)', [nomeValido(nome), corValida(cor), pos]).lastInsertRowid);
}

export function criarTag(nome, cor, userId = null) {
  const n = nomeValido(nome, 30);
  if (get('SELECT id FROM wa_grupo_tags WHERE nome = ? COLLATE NOCASE', [n])) throw new ErroHttp(409, `Já existe uma tag "${n}"`);
  return Number(run('INSERT INTO wa_grupo_tags (nome, cor, created_by) VALUES (?, ?, ?)', [n, corValida(cor), userId]).lastInsertRowid);
}

export function definirTags(jid, ids) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(idValido).filter(Boolean))];
  const existentes = new Set(all('SELECT id FROM wa_grupo_tags').map((t) => t.id));
  tx(() => {
    run('DELETE FROM wa_grupo_card_tags WHERE jid = ?', [jid]);
    for (const id of lista) if (existentes.has(id)) run('INSERT INTO wa_grupo_card_tags (jid, tag_id) VALUES (?, ?)', [jid, id]);
  });
}

function listarComentarios(jid) {
  return all(
    `SELECT c.id, c.texto, c.created_at, c.editado_em, c.user_id, u.name AS autor, u.photo_at AS autor_foto
       FROM wa_grupo_comentarios c LEFT JOIN users u ON u.id = c.user_id WHERE c.jid = ? ORDER BY c.created_at, c.id`,
    [jid]
  );
}

function comentarioDoUsuario(id, user) {
  const c = get('SELECT id, jid, user_id FROM wa_grupo_comentarios WHERE id = ?', [id]);
  if (!c) throw new ErroHttp(404, 'Comentário não encontrado');
  if (c.user_id !== user.id && user.role !== 'admin') throw new ErroHttp(403, 'Só quem escreveu (ou um administrador) pode mudar este comentário');
  return c;
}

const textoComentario = (t) => {
  const texto = String(t || '').trim();
  if (!texto) throw new ErroHttp(400, 'Escreva o comentário');
  if (texto.length > 4000) throw new ErroHttp(400, 'Comentário longo demais (máximo 4.000 caracteres)');
  return texto;
};

export default {
  name: 'grupos',
  register(app) {
    const r = Router();
    r.use(exigirLogin, exigirPermissao('whatsapp'));

    r.get('/', rota((req, res) => res.json(montarKanban())));

    // ---------- colunas
    r.post('/colunas', rota((req, res) => {
      const id = criarColuna(req.body?.nome, req.body?.cor);
      avisar();
      res.status(201).json({ id });
    }));
    r.patch('/colunas/:id', rota((req, res) => {
      const id = idValido(req.params.id);
      if (!id || !colunaExiste(id)) throw new ErroHttp(404, 'Coluna não encontrada');
      if (req.body?.nome !== undefined) run('UPDATE wa_grupo_colunas SET nome = ? WHERE id = ?', [nomeValido(req.body.nome), id]);
      if (req.body?.cor !== undefined) run('UPDATE wa_grupo_colunas SET cor = ? WHERE id = ?', [corValida(req.body.cor), id]);
      avisar();
      res.json({ ok: true });
    }));
    r.put('/colunas/ordem', rota((req, res) => {
      const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(idValido).filter(Boolean);
      tx(() => ids.forEach((id, pos) => run('UPDATE wa_grupo_colunas SET posicao = ? WHERE id = ?', [pos, id])));
      avisar();
      res.json({ ok: true });
    }));
    // Excluir a coluna não some com os grupos: eles voltam para "Novos grupos"
    r.delete('/colunas/:id', rota((req, res) => {
      const id = idValido(req.params.id);
      if (!id || !colunaExiste(id)) throw new ErroHttp(404, 'Coluna não encontrada');
      tx(() => {
        run('UPDATE wa_grupo_cards SET coluna_id = NULL WHERE coluna_id = ?', [id]);
        run('DELETE FROM wa_grupo_colunas WHERE id = ?', [id]);
      });
      avisar();
      res.json({ ok: true });
    }));

    // ---------- cartões
    r.put('/cards/:jid/mover', rota((req, res) => {
      const jid = jidValido(req.params.jid);
      const antes = req.body?.antes_de ? jidValido(req.body.antes_de) : null;
      moverGrupo(jid, req.body?.coluna_id ?? null, antes, req.user.id);
      avisar({ jid });
      res.json({ ok: true });
    }));
    r.patch('/cards/:jid', rota((req, res) => {
      const jid = jidValido(req.params.jid);
      if (req.body?.oculto !== undefined) {
        garantirCard(jid);
        run('UPDATE wa_grupo_cards SET oculto = ?, updated_at = ?, updated_by = ? WHERE jid = ?', [req.body.oculto ? 1 : 0, agora(), req.user.id, jid]);
      }
      avisar({ jid });
      res.json({ ok: true });
    }));
    r.put('/cards/:jid/tags', rota((req, res) => {
      const jid = jidValido(req.params.jid);
      definirTags(jid, req.body?.ids);
      avisar({ jid });
      res.json({ ok: true });
    }));

    // ---------- comentários (todos veem; editar/apagar: quem escreveu ou administrador)
    r.get('/cards/:jid/comentarios', rota((req, res) => res.json({ comentarios: listarComentarios(jidValido(req.params.jid)) })));
    r.post('/cards/:jid/comentarios', rota((req, res) => {
      const jid = jidValido(req.params.jid);
      const id = Number(run('INSERT INTO wa_grupo_comentarios (jid, user_id, texto) VALUES (?, ?, ?)', [jid, req.user.id, textoComentario(req.body?.texto)]).lastInsertRowid);
      avisar({ jid, comentario: true });
      res.status(201).json({ id, comentarios: listarComentarios(jid) });
    }));
    r.patch('/comentarios/:id', rota((req, res) => {
      const c = comentarioDoUsuario(idValido(req.params.id), req.user);
      run('UPDATE wa_grupo_comentarios SET texto = ?, editado_em = ? WHERE id = ?', [textoComentario(req.body?.texto), agora(), c.id]);
      avisar({ jid: c.jid, comentario: true });
      res.json({ ok: true, comentarios: listarComentarios(c.jid) });
    }));
    r.delete('/comentarios/:id', rota((req, res) => {
      const c = comentarioDoUsuario(idValido(req.params.id), req.user);
      run('DELETE FROM wa_grupo_comentarios WHERE id = ?', [c.id]);
      avisar({ jid: c.jid, comentario: true });
      res.json({ ok: true, comentarios: listarComentarios(c.jid) });
    }));

    // ---------- tags
    r.post('/tags', rota((req, res) => {
      const id = criarTag(req.body?.nome, req.body?.cor, req.user.id);
      avisar();
      res.status(201).json({ id });
    }));
    r.patch('/tags/:id', rota((req, res) => {
      const id = idValido(req.params.id);
      if (!id || !get('SELECT id FROM wa_grupo_tags WHERE id = ?', [id])) throw new ErroHttp(404, 'Tag não encontrada');
      if (req.body?.nome !== undefined) {
        const n = nomeValido(req.body.nome, 30);
        if (get('SELECT id FROM wa_grupo_tags WHERE nome = ? COLLATE NOCASE AND id <> ?', [n, id])) throw new ErroHttp(409, `Já existe uma tag "${n}"`);
        run('UPDATE wa_grupo_tags SET nome = ? WHERE id = ?', [n, id]);
      }
      if (req.body?.cor !== undefined) run('UPDATE wa_grupo_tags SET cor = ? WHERE id = ?', [corValida(req.body.cor), id]);
      avisar();
      res.json({ ok: true });
    }));
    r.delete('/tags/:id', rota((req, res) => {
      const id = idValido(req.params.id);
      run('DELETE FROM wa_grupo_tags WHERE id = ?', [id]);
      avisar();
      res.json({ ok: true });
    }));

    app.use('/api/grupos', r);
  },
};
