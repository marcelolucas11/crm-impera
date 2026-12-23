// Kanban de grupos do WhatsApp (tela WhatsApp → botão "Grupos"): organiza os grupos de clientes em colunas, com tags
// coloridas e comentários da equipe.
//
// Cada ambiente vê só os grupos dos números dele (whatsapp/gruposDoNumero.js). Cada usuário tem o SEU setup: colunas, tags,
// onde cada grupo está e grupos ocultos são dele (migração 028). Os comentários são da equipe: num grupo com dois números da
// empresa, os dois lados veem. Todo grupo do ambiente aparece sozinho na coluna fixa "Novos grupos"
// (coluna_id = null) até o usuário arrastar para uma coluna dele. Nada aqui mexe no WhatsApp: fica tudo só no CRM.
// Exige a permissão de ver o WhatsApp. Toda mudança avisa as telas abertas (evento "grupos"); mudança do setup leva
// "usuario" para só as telas daquela pessoa recarregarem.
import { Router } from 'express';
import { all, get, run, tx, agora } from '../../db.js';
import { exigirLogin, exigirPermissao } from '../auth/middleware.js';
import { ErroHttp, idValido, criarRota } from '../../util.js';
import { emitir } from '../../tempoReal.js';
import { memoizar } from '../../cache.js';
import { telefoneDoJid } from '../whatsapp/ligacao.js';
import { grupoDaquiSql, grupoEhDaqui } from '../whatsapp/gruposDoNumero.js';
import { numeroNoContexto } from '../../ambiente.js';
import { enviarArquivoSeguro } from '../../arquivos.js';
import {
  receberAnexo, anexosSoltos, ligarAoComentario, anexosDoComentario, anexosDoGrupo, anexoPublicado, caminhoDoAnexo, apagarDoDisco,
} from './anexos.js';

const rota = criarRota('grupos');
const JID_GRUPO = /^[\w.-]+@g\.us$/;
const COR = /^#[0-9a-f]{6}$/i;
export const COR_PADRAO = '#d7b870';

const avisar = (dados = {}) => emitir('grupos', { mudou: true, ...dados });
// Mudança no setup de uma pessoa: as telas dos outros usuários ignoram
const avisarUsuario = (userId, dados = {}) => avisar({ usuario: userId, ...dados });

function jidValido(jid) {
  const j = String(jid || '').trim();
  if (!JID_GRUPO.test(j)) throw new ErroHttp(400, 'Grupo inválido');
  return j;
}
// Grupo citado num pedido: só vale se for de um número deste ambiente
function exigirGrupo(jid) {
  const j = jidValido(jid);
  if (!grupoEhDaqui(j)) throw new ErroHttp(404, 'Grupo não encontrado neste ambiente');
  return j;
}
function nomeValido(nome, max = 40) {
  const n = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!n) throw new ErroHttp(400, 'Escreva o nome');
  if (n.length > max) throw new ErroHttp(400, `O nome pode ter no máximo ${max} caracteres`);
  return n;
}
const corValida = (cor, padrao = COR_PADRAO) => (COR.test(String(cor || '')) ? String(cor).toLowerCase() : padrao);
function usuarioValido(userId) {
  const id = idValido(userId);
  if (!id) throw new ErroHttp(401, 'Faça login para continuar');
  return id;
}
const colunaDoUsuario = (userId, id) => Boolean(id && get('SELECT id FROM wa_gk_colunas WHERE id = ? AND user_id = ?', [id, userId]));
const tagDoUsuario = (userId, id) => Boolean(id && get('SELECT id FROM wa_gk_tags WHERE id = ? AND user_id = ?', [id, userId]));

// Linha do grupo no kanban do usuário (cria na primeira vez que ele mexe no grupo)
function garantirCard(userId, jid) {
  run('INSERT INTO wa_gk_cards (user_id, jid, coluna_id, posicao) VALUES (?, ?, NULL, 0) ON CONFLICT(user_id, jid) DO NOTHING', [userId, jid]);
}

// ------------------------------------------------------------------ leitura

// Última mensagem de cada grupo nos números do ambiente (prévia no cartão), guardada até chegar mensagem nova
const TABELAS = ['wa_messages', 'wa_instances', 'ambiente_numeros'];
const ultimas = () => memoizar('grupos|ultimas', TABELAS, 5 * 60000, () => new Map());
function ultimaMensagem(jid, contatos) {
  const cache = ultimas();
  if (!cache.has(jid)) {
    cache.set(jid, get(
      `SELECT body, legenda, type, from_me, deleted_at, participant_name, participant_jid FROM wa_messages
        WHERE chat_jid = ? AND hidden_at IS NULL AND num_ok(instance_id) ORDER BY timestamp DESC, id DESC LIMIT 1`,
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

// Última mensagem e não lidas de cada grupo em cada WhatsApp do ambiente. Os números são separados: num grupo com os dois números
// da empresa cada um guarda a sua cópia da mensagem, então as não lidas são contadas por número (somar contaria em dobro).
const resumoGrupos = () => memoizar('grupos|resumo', TABELAS, 60000, () => all(
  `SELECT chat_jid, instance_id, max(timestamp) AS ultima_em,
          sum(CASE WHEN from_me = 0 AND read_at IS NULL THEN 1 ELSE 0 END) AS nao_lidas
     FROM wa_messages WHERE hidden_at IS NULL AND chat_jid LIKE '%@g.us' GROUP BY chat_jid, instance_id`
).filter((r) => numeroNoContexto(r.instance_id)));

/** Tudo o que a tela do kanban do usuário precisa: as colunas e tags dele, e os cartões (grupos dos números do ambiente) */
export function montarKanban(userId) {
  const uid = usuarioValido(userId);
  const colunas = all('SELECT id, nome, cor, posicao FROM wa_gk_colunas WHERE user_id = ? ORDER BY posicao, id', [uid]);
  const tags = all('SELECT id, nome, cor FROM wa_gk_tags WHERE user_id = ? ORDER BY nome COLLATE NOCASE', [uid]);

  // Grupos conhecidos: com mensagens no CRM ou guardados como conversa de grupo.
  // numeros: { id do WhatsApp: { nao_lidas, ultima_em } } — a tela mostra as não lidas do WhatsApp escolhido.
  const porJid = new Map();
  const vazio = () => ({ ultima_em: null, nao_lidas: 0, numeros: {} });
  for (const r of resumoGrupos()) {
    if (!porJid.has(r.chat_jid)) porJid.set(r.chat_jid, vazio());
    const g = porJid.get(r.chat_jid);
    if (!g.ultima_em || r.ultima_em > g.ultima_em) g.ultima_em = r.ultima_em;
    g.nao_lidas = Math.max(g.nao_lidas, r.nao_lidas || 0);
    if (r.instance_id) g.numeros[r.instance_id] = { nao_lidas: r.nao_lidas || 0, ultima_em: r.ultima_em };
  }
  const chats = new Map(all(`SELECT jid, name, archived FROM wa_chats WHERE (is_group = 1 OR jid LIKE '%@g.us') AND ${grupoDaquiSql('jid')}`).map((c) => [c.jid, c]));
  for (const jid of chats.keys()) if (!porJid.has(jid)) porJid.set(jid, vazio());
  const cards = new Map(all('SELECT jid, coluna_id, posicao, oculto FROM wa_gk_cards WHERE user_id = ?', [uid]).map((c) => [c.jid, c]));
  for (const jid of cards.keys()) if (!porJid.has(jid) && grupoEhDaqui(jid)) porJid.set(jid, vazio());

  const tagsPorJid = new Map();
  for (const t of all('SELECT jid, tag_id FROM wa_gk_card_tags WHERE user_id = ?', [uid])) {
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
      `SELECT c.id, c.jid, c.texto, c.created_at, u.name AS autor,
              (SELECT group_concat(a.nome, ', ') FROM wa_grupo_anexos a WHERE a.comentario_id = c.id) AS arquivos
         FROM wa_grupo_comentarios c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.id IN (${fatia.map(() => '?').join(',')})`,
      fatia
    )) ultimosComentarios.set(c.jid, { autor: c.autor, texto: c.texto.slice(0, 140), arquivos: c.arquivos?.slice(0, 140) || null, em: c.created_at });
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
      numeros: r.numeros,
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

/** Move um grupo para a coluna do usuário (null = Novos grupos), antes do grupo indicado (ou no fim) */
export function moverGrupo(userId, jid, colunaId, antesDe = null) {
  const uid = usuarioValido(userId);
  const destino = colunaId === null || colunaId === undefined || colunaId === '' ? null : idValido(colunaId);
  if (destino !== null && !colunaDoUsuario(uid, destino)) throw new ErroHttp(404, 'Coluna não encontrada');
  tx(() => {
    garantirCard(uid, jid);
    run('UPDATE wa_gk_cards SET coluna_id = ?, oculto = 0, updated_at = ? WHERE user_id = ? AND jid = ?', [destino, agora(), uid, jid]);
    if (destino === null) return;
    // Renumera a coluna com o grupo na posição pedida
    const ordem = all('SELECT jid FROM wa_gk_cards WHERE user_id = ? AND coluna_id = ? AND jid <> ? ORDER BY posicao, updated_at', [uid, destino, jid]).map((r) => r.jid);
    const i = antesDe ? ordem.indexOf(antesDe) : -1;
    ordem.splice(i >= 0 ? i : ordem.length, 0, jid);
    ordem.forEach((j, pos) => run('UPDATE wa_gk_cards SET posicao = ? WHERE user_id = ? AND jid = ?', [pos, uid, j]));
  });
}

export function criarColuna(userId, nome, cor) {
  const uid = usuarioValido(userId);
  const pos = (get('SELECT MAX(posicao) AS p FROM wa_gk_colunas WHERE user_id = ?', [uid])?.p ?? -1) + 1;
  return Number(run('INSERT INTO wa_gk_colunas (user_id, nome, cor, posicao) VALUES (?, ?, ?, ?)', [uid, nomeValido(nome), corValida(cor), pos]).lastInsertRowid);
}

export function editarColuna(userId, id, { nome, cor } = {}) {
  const uid = usuarioValido(userId);
  const col = idValido(id);
  if (!colunaDoUsuario(uid, col)) throw new ErroHttp(404, 'Coluna não encontrada');
  if (nome !== undefined) run('UPDATE wa_gk_colunas SET nome = ? WHERE id = ?', [nomeValido(nome), col]);
  if (cor !== undefined) run('UPDATE wa_gk_colunas SET cor = ? WHERE id = ?', [corValida(cor), col]);
}

export function ordenarColunas(userId, ids) {
  const uid = usuarioValido(userId);
  const lista = (Array.isArray(ids) ? ids : []).map(idValido).filter(Boolean);
  tx(() => lista.forEach((id, pos) => run('UPDATE wa_gk_colunas SET posicao = ? WHERE id = ? AND user_id = ?', [pos, id, uid])));
}

// Excluir a coluna não some com os grupos: eles voltam para "Novos grupos"
export function excluirColuna(userId, id) {
  const uid = usuarioValido(userId);
  const col = idValido(id);
  if (!colunaDoUsuario(uid, col)) throw new ErroHttp(404, 'Coluna não encontrada');
  tx(() => {
    run('UPDATE wa_gk_cards SET coluna_id = NULL WHERE user_id = ? AND coluna_id = ?', [uid, col]);
    run('DELETE FROM wa_gk_colunas WHERE id = ? AND user_id = ?', [col, uid]);
  });
}

export function ocultarGrupo(userId, jid, oculto) {
  const uid = usuarioValido(userId);
  garantirCard(uid, jid);
  run('UPDATE wa_gk_cards SET oculto = ?, updated_at = ? WHERE user_id = ? AND jid = ?', [oculto ? 1 : 0, agora(), uid, jid]);
}

function nomeDeTagLivre(uid, nome, menosId = 0) {
  const n = nomeValido(nome, 30);
  if (get('SELECT id FROM wa_gk_tags WHERE user_id = ? AND nome = ? COLLATE NOCASE AND id <> ?', [uid, n, menosId])) {
    throw new ErroHttp(409, `Você já tem uma tag "${n}"`);
  }
  return n;
}

export function criarTag(userId, nome, cor) {
  const uid = usuarioValido(userId);
  const n = nomeDeTagLivre(uid, nome);
  return Number(run('INSERT INTO wa_gk_tags (user_id, nome, cor) VALUES (?, ?, ?)', [uid, n, corValida(cor)]).lastInsertRowid);
}

export function editarTag(userId, id, { nome, cor } = {}) {
  const uid = usuarioValido(userId);
  const tag = idValido(id);
  if (!tagDoUsuario(uid, tag)) throw new ErroHttp(404, 'Tag não encontrada');
  if (nome !== undefined) run('UPDATE wa_gk_tags SET nome = ? WHERE id = ?', [nomeDeTagLivre(uid, nome, tag), tag]);
  if (cor !== undefined) run('UPDATE wa_gk_tags SET cor = ? WHERE id = ?', [corValida(cor), tag]);
}

export function apagarTag(userId, id) {
  const uid = usuarioValido(userId);
  run('DELETE FROM wa_gk_tags WHERE id = ? AND user_id = ?', [idValido(id), uid]);
}

/** Tags do usuário no grupo (ids de tags de outra pessoa são ignorados) */
export function definirTags(userId, jid, ids) {
  const uid = usuarioValido(userId);
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(idValido).filter(Boolean))];
  const minhas = new Set(all('SELECT id FROM wa_gk_tags WHERE user_id = ?', [uid]).map((t) => t.id));
  tx(() => {
    run('DELETE FROM wa_gk_card_tags WHERE user_id = ? AND jid = ?', [uid, jid]);
    for (const id of lista) if (minhas.has(id)) run('INSERT INTO wa_gk_card_tags (user_id, jid, tag_id) VALUES (?, ?, ?)', [uid, jid, id]);
  });
}

function listarComentarios(jid) {
  const anexos = anexosDoGrupo(jid);
  return all(
    `SELECT c.id, c.texto, c.created_at, c.editado_em, c.user_id, u.name AS autor, u.photo_at AS autor_foto
       FROM wa_grupo_comentarios c LEFT JOIN users u ON u.id = c.user_id WHERE c.jid = ? ORDER BY c.created_at, c.id`,
    [jid]
  ).map((c) => ({ ...c, anexos: anexos.get(c.id) || [] }));
}

function comentarioDoUsuario(id, user) {
  const c = get('SELECT id, jid, user_id FROM wa_grupo_comentarios WHERE id = ?', [id]);
  if (!c || !grupoEhDaqui(c.jid)) throw new ErroHttp(404, 'Comentário não encontrado');
  if (c.user_id !== user.id && user.role !== 'admin') throw new ErroHttp(403, 'Só quem escreveu (ou um administrador) pode mudar este comentário');
  return c;
}

// Com arquivo, o texto é opcional
const textoComentario = (t, temArquivo = false) => {
  const texto = String(t || '').trim();
  if (!texto && !temArquivo) throw new ErroHttp(400, 'Escreva o comentário');
  if (texto.length > 4000) throw new ErroHttp(400, 'Comentário longo demais (máximo 4.000 caracteres)');
  return texto;
};

export default {
  name: 'grupos',
  register(app) {
    const r = Router();
    r.use(exigirLogin, exigirPermissao('whatsapp'));

    r.get('/', rota((req, res) => res.json(montarKanban(req.user.id))));

    // ---------- colunas (de cada usuário)
    r.post('/colunas', rota((req, res) => {
      const id = criarColuna(req.user.id, req.body?.nome, req.body?.cor);
      avisarUsuario(req.user.id);
      res.status(201).json({ id });
    }));
    r.put('/colunas/ordem', rota((req, res) => {
      ordenarColunas(req.user.id, req.body?.ids);
      avisarUsuario(req.user.id);
      res.json({ ok: true });
    }));
    r.patch('/colunas/:id', rota((req, res) => {
      editarColuna(req.user.id, req.params.id, { nome: req.body?.nome, cor: req.body?.cor });
      avisarUsuario(req.user.id);
      res.json({ ok: true });
    }));
    r.delete('/colunas/:id', rota((req, res) => {
      excluirColuna(req.user.id, req.params.id);
      avisarUsuario(req.user.id);
      res.json({ ok: true });
    }));

    // ---------- cartões (posição, ocultar e tags: de cada usuário)
    r.put('/cards/:jid/mover', rota((req, res) => {
      const jid = exigirGrupo(req.params.jid);
      const antes = req.body?.antes_de ? jidValido(req.body.antes_de) : null;
      moverGrupo(req.user.id, jid, req.body?.coluna_id ?? null, antes);
      avisarUsuario(req.user.id, { jid });
      res.json({ ok: true });
    }));
    r.patch('/cards/:jid', rota((req, res) => {
      const jid = exigirGrupo(req.params.jid);
      if (req.body?.oculto !== undefined) ocultarGrupo(req.user.id, jid, req.body.oculto);
      avisarUsuario(req.user.id, { jid });
      res.json({ ok: true });
    }));
    r.put('/cards/:jid/tags', rota((req, res) => {
      const jid = exigirGrupo(req.params.jid);
      definirTags(req.user.id, jid, req.body?.ids);
      avisarUsuario(req.user.id, { jid });
      res.json({ ok: true });
    }));

    // ---------- comentários (todos que têm o grupo veem; editar/apagar: quem escreveu ou administrador)
    r.get('/cards/:jid/comentarios', rota((req, res) => res.json({ comentarios: listarComentarios(exigirGrupo(req.params.jid)) })));
    r.post('/cards/:jid/comentarios', rota((req, res) => {
      const jid = exigirGrupo(req.params.jid);
      const anexos = anexosSoltos(req.body?.anexos, req.user.id);
      const texto = textoComentario(req.body?.texto, anexos.length > 0);
      const id = tx(() => {
        const novo = Number(run('INSERT INTO wa_grupo_comentarios (jid, user_id, texto) VALUES (?, ?, ?)', [jid, req.user.id, texto]).lastInsertRowid);
        ligarAoComentario(anexos, novo);
        return novo;
      });
      avisar({ jid, comentario: true });
      res.status(201).json({ id, comentarios: listarComentarios(jid) });
    }));
    r.patch('/comentarios/:id', rota((req, res) => {
      const c = comentarioDoUsuario(idValido(req.params.id), req.user);
      run('UPDATE wa_grupo_comentarios SET texto = ?, editado_em = ? WHERE id = ?', [textoComentario(req.body?.texto, anexosDoComentario(c.id).length > 0), agora(), c.id]);
      avisar({ jid: c.jid, comentario: true });
      res.json({ ok: true, comentarios: listarComentarios(c.jid) });
    }));
    r.delete('/comentarios/:id', rota((req, res) => {
      const c = comentarioDoUsuario(idValido(req.params.id), req.user);
      const anexos = anexosDoComentario(c.id);
      run('DELETE FROM wa_grupo_comentarios WHERE id = ?', [c.id]); // os anexos saem do banco junto (cascade)
      apagarDoDisco(anexos);
      avisar({ jid: c.jid, comentario: true });
      res.json({ ok: true, comentarios: listarComentarios(c.jid) });
    }));

    // ---------- arquivos dos comentários (quem tem o grupo baixa; apagar: quem escreveu o comentário ou administrador)
    r.post('/anexos', rota(async (req, res) => res.status(201).json({ anexo: await receberAnexo(req, req.user.id) })));
    r.get('/anexos/:id', rota((req, res) => {
      const a = anexoPublicado(idValido(req.params.id));
      exigirGrupo(a.jid);
      // no-store: depois de apagado, o arquivo não fica guardado no navegador
      enviarArquivoSeguro(res, caminhoDoAnexo(a), { mime: a.mime, nome: a.nome, download: req.query.download === '1', cache: 'private, no-store' });
    }));
    r.delete('/anexos/:id', rota((req, res) => {
      const a = anexoPublicado(idValido(req.params.id));
      const c = comentarioDoUsuario(a.comentario_id, req.user);
      tx(() => {
        run('DELETE FROM wa_grupo_anexos WHERE id = ?', [a.id]);
        // Era só o arquivo, sem texto: o comentário vazio sai junto
        if (!anexosDoComentario(c.id).length) run("DELETE FROM wa_grupo_comentarios WHERE id = ? AND texto = ''", [c.id]);
      });
      apagarDoDisco([a]);
      avisar({ jid: c.jid, comentario: true });
      res.json({ ok: true, comentarios: listarComentarios(c.jid) });
    }));

    // ---------- tags (de cada usuário)
    r.post('/tags', rota((req, res) => {
      const id = criarTag(req.user.id, req.body?.nome, req.body?.cor);
      avisarUsuario(req.user.id);
      res.status(201).json({ id });
    }));
    r.patch('/tags/:id', rota((req, res) => {
      editarTag(req.user.id, req.params.id, { nome: req.body?.nome, cor: req.body?.cor });
      avisarUsuario(req.user.id);
      res.json({ ok: true });
    }));
    r.delete('/tags/:id', rota((req, res) => {
      apagarTag(req.user.id, req.params.id);
      avisarUsuario(req.user.id);
      res.json({ ok: true });
    }));

    app.use('/api/grupos', r);
  },
};
