// Direct do Instagram dentro do CRM: conversas, mensagens (texto, fotos, vídeos, áudios, respostas a Stories, menções),
// envio, leitura, estado da conversa e ligação com os leads do kanban. Quem busca e entrega é a sessão do Instagram (login/).
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, tx, agora } from '../../db.js';
import { config } from '../../config.js';
import { registrarEvento, lerJson } from '../../events.js';
import { emitir } from '../../tempoReal.js';
import { avisarGancho } from '../../ganchos.js';
import { ErroHttp, normalizarTelefone } from '../../util.js';
import { criarLead, encontrarExistente, registrarContatoLead } from '../leads/service.js';
import { baixarArquivo } from './graph.js';
import { obterPerfil } from './perfis.js';
import { enviar as enviarPelaSessao } from './login/index.js';
import { noAmbiente, donoDoPerfil } from '../../ambiente.js';
import { PASTA } from './config.js';

const MAX_BYTES_TEXTO = 1000;
const MAX_ANEXO = 25 * 1024 * 1024;

function tipoDaMensagem({ texto, anexos, story, naoSuportada }) {
  if (story?.tipo === 'resposta') return 'story_resposta';
  if (story?.tipo === 'mencao') return 'story_mencao';
  if (naoSuportada) return 'nao_suportada';
  const primeiro = anexos?.[0]?.tipo;
  if (primeiro) return primeiro;
  return texto ? 'texto' : 'nao_suportada';
}

const PREVIA = {
  imagem: '📷 Foto', video: '🎥 Vídeo', audio: '🎤 Áudio', arquivo: '📄 Arquivo', story_resposta: '↩️ Respondeu seu story',
  story_mencao: '📣 Mencionou você no story', post: '🖼 Publicação', reel: '🎞 Reel', compartilhamento: '🔗 Compartilhou', nao_suportada: 'Mensagem que só abre no app',
};
const previaDe = (tipo, texto) => {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (tipo === 'texto') return t.slice(0, 200);
  return `${PREVIA[tipo] || tipo}${t ? ` · ${t.slice(0, 160)}` : ''}`;
};

// ------------------------------------------------------------------ conversas

export function garantirConversa(perfilId, igsid) {
  run('INSERT INTO ig_conversas (perfil_id, igsid) VALUES (?, ?) ON CONFLICT(perfil_id, igsid) DO NOTHING', [perfilId, String(igsid)]);
  return get('SELECT * FROM ig_conversas WHERE perfil_id = ? AND igsid = ?', [perfilId, String(igsid)]);
}

export function obterConversa(id) {
  const c = get('SELECT * FROM ig_conversas WHERE id = ?', [id]);
  if (!c) throw new ErroHttp(404, 'Conversa não encontrada');
  return c;
}

function atualizarResumoDaConversa(conversaId) {
  const ultima = get('SELECT tipo, texto, de_mim, timestamp FROM ig_mensagens WHERE conversa_id = ? ORDER BY timestamp DESC, id DESC LIMIT 1', [conversaId]);
  const dele = get('SELECT max(timestamp) AS t FROM ig_mensagens WHERE conversa_id = ? AND de_mim = 0', [conversaId])?.t || null;
  const primeira = get('SELECT min(timestamp) AS t FROM ig_mensagens WHERE conversa_id = ?', [conversaId])?.t || null;
  run('UPDATE ig_conversas SET ultima_em = ?, ultima_previa = ?, ultima_minha = ?, ultima_dele_em = ?, primeira_em = ? WHERE id = ?', [
    ultima?.timestamp || null, ultima ? previaDe(ultima.tipo, ultima.texto) : null, ultima?.de_mim ? 1 : 0, dele, primeira, conversaId,
  ]);
}

// ------------------------------------------------------------------ gravar mensagens

// Mídias: os links do Instagram expiram, então o CRM baixa logo. Poucas por vez; as que acabaram de chegar passam na frente do histórico.
const DOWNLOADS_JUNTOS = 3;
const filaDeMidias = [];
let baixando = 0;
function baixarDepois(mensagemId, { antes = false } = {}) {
  if (antes) filaDeMidias.unshift(mensagemId);
  else filaDeMidias.push(mensagemId);
  andarFila();
}
function andarFila() {
  while (baixando < DOWNLOADS_JUNTOS && filaDeMidias.length) {
    baixando++;
    baixarMidiasDaMensagem(filaDeMidias.shift()).catch(() => {}).finally(() => { baixando--; andarFila(); });
  }
}

/** A mesma mensagem já guardada: pelo id ou, nas que vieram pela API oficial (outro formato de id), pelo segundo e por quem mandou */
function jaGuardada(conversaId, { mid, deMim }, timestamp) {
  if (!mid) return null;
  const igual = get('SELECT * FROM ig_mensagens WHERE mid = ?', [mid]);
  if (igual || !mid.startsWith('mid.')) return igual || null;
  const daApi = get("SELECT * FROM ig_mensagens WHERE conversa_id = ? AND de_mim = ? AND substr(timestamp, 1, 19) = ? AND mid LIKE 'aWdf%' LIMIT 1", [conversaId, deMim ? 1 : 0, timestamp.slice(0, 19)]);
  if (daApi) run('UPDATE ig_mensagens SET mid = ? WHERE id = ?', [mid, daApi.id]);
  return daApi || null;
}

/** Estava guardada só como aviso ("Fulano enviou um anexo.") e agora veio com o conteúdo: completa a mesma linha */
function completarMensagem(m, { tipo, dados, anexos }) {
  if (dados.incompleta || ['crm', 'ia', 'assistente'].includes(m.origem) || m.anexos !== '[]' || m.story_url) return m;
  if (tipo === m.tipo && (dados.texto || null) === m.texto) return m;
  run('UPDATE ig_mensagens SET tipo = ?, texto = ?, anexos = ?, story_url = ?, resposta_mid = COALESCE(?, resposta_mid) WHERE id = ?', [
    tipo, dados.texto || null, JSON.stringify(anexos), dados.story?.url || null, dados.respostaMid || null, m.id,
  ]);
  if (anexos.length || dados.story?.url) baixarDepois(m.id);
  atualizarResumoDaConversa(m.conversa_id);
  return get('SELECT * FROM ig_mensagens WHERE id = ?', [m.id]);
}

/**
 * Grava uma mensagem (sem duplicar). dados:
 *  { igsid, mid, deMim, timestamp, texto, anexos: [{ tipo, url, previa, mime }], story: { tipo: 'resposta'|'mencao', url },
 *    respostaMid, naoSuportada, incompleta, origem, enviadoPor }
 * opcoes.aoVivo: avisa a tela, a Alice e o resto do CRM (mensagem nova de verdade)
 * opcoes.historico: mensagem antiga sendo importada (não conta como não lida nem tira a conversa das arquivadas)
 * Devolve { mensagem, nova }.
 */
export function registrarMensagem(perfil, dados, { aoVivo = false, historico = false } = {}) {
  const conversa = garantirConversa(perfil.id, dados.igsid);
  const anexos = (dados.anexos || []).map((a) => ({ tipo: a.tipo, url: a.url || null, ...(a.previa ? { previa: a.previa } : {}), mime: a.mime || null, nome: a.nome || null, local: null }));
  const tipo = tipoDaMensagem({ texto: dados.texto, anexos, story: dados.story, naoSuportada: dados.naoSuportada });
  const timestamp = dados.timestamp || agora();
  const existente = jaGuardada(conversa.id, dados, timestamp);
  if (existente) return { mensagem: completarMensagem(existente, { tipo, dados, anexos }), nova: false };
  const id = Number(run(
    `INSERT INTO ig_mensagens (conversa_id, mid, de_mim, tipo, texto, anexos, story_url, resposta_mid, origem, enviado_por, status, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      conversa.id, dados.mid || null, dados.deMim ? 1 : 0, tipo, dados.texto || null, JSON.stringify(anexos),
      dados.story?.url || null, dados.respostaMid || null, dados.deMim ? dados.origem || 'celular' : null, dados.enviadoPor || null,
      dados.deMim ? 2 : null, timestamp,
    ]
  ).lastInsertRowid);

  if (!historico && !dados.deMim) run('UPDATE ig_conversas SET nao_lidas = nao_lidas + 1, arquivada = 0 WHERE id = ?', [conversa.id]);
  // Alguém da equipe respondeu pelo app do Instagram: deixa de ser não lida
  if (!historico && dados.deMim && !dados.origem) run('UPDATE ig_conversas SET nao_lidas = 0, marcada_nao_lida = 0 WHERE id = ?', [conversa.id]);
  if (dados.deMim && conversa.lead_id) registrarContatoLead(conversa.lead_id, timestamp);
  atualizarResumoDaConversa(conversa.id);
  const mensagem = get('SELECT * FROM ig_mensagens WHERE id = ?', [id]);

  if (anexos.some((a) => a.url) || dados.story?.url) baixarDepois(id, { antes: !historico });
  if (aoVivo) {
    emitir('instagram', { conversa: conversa.id, nova: true, perfil: perfil.id });
    if (!dados.deMim) avisarGancho('instagram:recebida', { conversaId: conversa.id, mensagemId: id, perfilId: perfil.id });
    else if (mensagem.origem === 'celular') avisarGancho('instagram:humana', { conversaId: conversa.id, mensagemId: id });
  }
  return { mensagem, nova: true };
}

/** Baixa as mídias de uma mensagem (anexos e o story respondido/mencionado) para a pasta do CRM */
export async function baixarMidiasDaMensagem(mensagemId) {
  const m = get('SELECT * FROM ig_mensagens WHERE id = ?', [mensagemId]);
  if (!m) return null;
  const anexos = lerJson(m.anexos, []);
  const pasta = path.join(PASTA(), 'dm', String(m.conversa_id));
  let mudou = false;
  for (const [i, a] of anexos.entries()) {
    // Post, reel e link: guarda só a miniatura (a tela abre o link)
    const origem = a.tipo === 'compartilhamento' ? a.previa : a.url;
    if (a.local || !origem || a.erro) continue;
    try {
      const r = await baixarArquivo(origem, path.join(pasta, `m${m.id}-${i}`), { maxBytes: MAX_ANEXO });
      a.local = path.relative(config.filesDir, r.caminho);
      a.mime = a.mime || r.mime;
      a.tamanho = r.tamanho;
    } catch (err) {
      a.erro = String(err.message || err).slice(0, 120);
    }
    mudou = true;
  }
  let storyLocal = m.story_local;
  if (m.story_url && !m.story_local) {
    try {
      const r = await baixarArquivo(m.story_url, path.join(pasta, `m${m.id}-story`), { maxBytes: MAX_ANEXO });
      storyLocal = path.relative(config.filesDir, r.caminho);
      mudou = true;
    } catch { /* story pode ter expirado */ }
  }
  if (mudou) {
    run('UPDATE ig_mensagens SET anexos = ?, story_local = ? WHERE id = ?', [JSON.stringify(anexos), storyLocal || null, m.id]);
    emitir('instagram', { conversa: m.conversa_id, midia: m.id });
  }
  return get('SELECT * FROM ig_mensagens WHERE id = ?', [mensagemId]);
}

/** Arquivo local de um anexo (indice) ou do story (indice = 'story') */
export function arquivoDaMidia(mensagemId, indice) {
  const m = get('SELECT anexos, story_local FROM ig_mensagens WHERE id = ?', [mensagemId]);
  if (!m) return null;
  let rel = null;
  let mime = null;
  if (indice === 'story') rel = m.story_local;
  else {
    const a = lerJson(m.anexos, [])[Number(indice) || 0];
    rel = a?.local || null;
    mime = a?.mime || null;
  }
  if (!rel) return null;
  const caminho = path.join(config.filesDir, rel);
  return fs.existsSync(caminho) ? { caminho, mime } : null;
}

export function arquivoFotoContato(conversaId) {
  const c = get('SELECT k.foto_local FROM ig_conversas c JOIN ig_contatos k ON k.perfil_id = c.perfil_id AND k.igsid = c.igsid WHERE c.id = ?', [conversaId]);
  if (!c?.foto_local) return null;
  const caminho = path.join(config.filesDir, c.foto_local);
  return fs.existsSync(caminho) ? caminho : null;
}

// ------------------------------------------------------------------ envio

/** Divide um texto em partes de até 1.000 bytes (limite do Instagram), quebrando em parágrafo, frase ou espaço */
export function dividirTexto(texto, maxBytes = MAX_BYTES_TEXTO) {
  const partes = [];
  let resto = String(texto || '').trim();
  const bytes = (s) => Buffer.byteLength(s, 'utf8');
  while (resto && bytes(resto) > maxBytes) {
    let corte = resto.length;
    while (corte > 0 && bytes(resto.slice(0, corte)) > maxBytes) corte = Math.floor(corte * 0.9);
    const trecho = resto.slice(0, corte);
    const quebra = Math.max(trecho.lastIndexOf('\n\n'), trecho.lastIndexOf('\n'), trecho.lastIndexOf('. '), trecho.lastIndexOf(' '));
    const fim = quebra > corte * 0.5 ? quebra + 1 : corte;
    partes.push(resto.slice(0, fim).trim());
    resto = resto.slice(fim).trim();
  }
  if (resto) partes.push(resto);
  return partes;
}

let entregar = enviarPelaSessao;
/** Testes: troca a entrega por fn(perfil, conversa, { texto } | { arquivo }) => id da mensagem */
export function definirEnvioFalso(fn) { entregar = fn; }

const TIPO_DO_MIME = [[/^image\//, 'imagem'], [/^video\//, 'video'], [/^audio\//, 'audio']];

/**
 * Envia pelo Direct. conteudo: { texto } ou { arquivo: { caminho, mime, nome } }
 * opcoes: { userId, origem: 'crm' | 'ia' | 'assistente' }
 * Devolve as mensagens gravadas.
 */
export async function enviar(conversaId, conteudo, { userId = null, origem = 'crm' } = {}) {
  const perfil = obterPerfil(obterConversa(conversaId).perfil_id);
  if (!perfil.ativo) throw new ErroHttp(409, 'Este perfil está desconectado');
  const gravadas = [];
  const mandar = async (mensagem, dados) => {
    const conversa = obterConversa(conversaId);
    const mid = await entregar(perfil, conversa, mensagem);
    const r = registrarMensagem(perfil, { igsid: conversa.igsid, mid, deMim: true, timestamp: agora(), origem, enviadoPor: userId, ...dados }, { aoVivo: true });
    gravadas.push(r.mensagem);
    return r.mensagem;
  };
  if (conteudo.arquivo) {
    const { caminho, mime, nome } = conteudo.arquivo;
    const tipo = TIPO_DO_MIME.find(([re]) => re.test(mime))?.[1];
    if (!tipo) throw new ErroHttp(400, 'Pelo Direct só dá para mandar foto, vídeo ou áudio');
    const mensagem = await mandar({ arquivo: { caminho, mime, tipo } }, { anexos: [{ tipo, mime, nome }] });
    // Guarda uma cópia na pasta da conversa (o arquivo enviado aparece no chat)
    const destino = path.join(PASTA(), 'dm', String(conversaId), `env-${Date.now()}${path.extname(caminho).slice(0, 6)}`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(caminho, destino);
    const anexos = [{ ...lerJson(mensagem.anexos, [])[0], local: path.relative(config.filesDir, destino), tamanho: fs.statSync(destino).size }];
    run('UPDATE ig_mensagens SET anexos = ? WHERE id = ?', [JSON.stringify(anexos), mensagem.id]);
  }
  for (const parte of dividirTexto(conteudo.texto)) await mandar({ texto: parte }, { texto: parte });
  if (!gravadas.length) throw new ErroHttp(400, 'Nada para enviar');
  // Mensagem da equipe pelo CRM: a pessoa foi respondida (some o "aguardando" e a Alice para)
  if (origem === 'crm') {
    run('UPDATE ig_conversas SET nao_lidas = 0, marcada_nao_lida = 0, aguardando_desde = NULL, aguardando_nota = NULL WHERE id = ?', [conversaId]);
    avisarGancho('instagram:humana', { conversaId, userId });
  }
  emitir('instagram', { conversa: conversaId });
  return gravadas;
}

// ------------------------------------------------------------------ lista e mensagens para a tela

const FILTROS = {
  todas: 'c.arquivada = 0',
  nao_lidas: 'c.arquivada = 0 AND (c.nao_lidas > 0 OR c.marcada_nao_lida = 1)',
  leads: 'c.arquivada = 0 AND c.lead_id IS NOT NULL',
  nao_leads: 'c.arquivada = 0 AND c.lead_id IS NULL',
  alice: "c.arquivada = 0 AND ia.status = 'ativa'",
  aguardando: "c.arquivada = 0 AND (c.aguardando_desde IS NOT NULL OR ia.status = 'aguardando_humano' OR EXISTS (SELECT 1 FROM ig_ia_sugestoes s WHERE s.conversa_id = c.id AND s.status = 'pendente'))",
  responder: 'c.arquivada = 0 AND c.ultima_minha = 0 AND c.ultima_dele_em IS NOT NULL',
  arquivadas: 'c.arquivada = 1',
};

/** Pastas do app do Instagram. "todas" junta tudo menos as ocultas (o que o Instagram julgou ser spam ou ofensivo)… */
export const PASTAS = ['principal', 'geral', 'solicitacoes', 'ocultas'];
/** …a não ser que seja um lead: o Instagram também esconde gente que preencheu o formulário */
const A_VISTA = "(c.pasta <> 'ocultas' OR c.lead_id IS NOT NULL)";
const NAO_LIDA = '(c.nao_lidas > 0 OR c.marcada_nao_lida = 1)';

export const naoLidasDoPerfil = (perfilId = null) => get(
  `SELECT count(*) AS n FROM ig_conversas c JOIN ig_perfis p ON p.id = c.perfil_id
    WHERE p.ativo = 1 AND perfil_ok(p.id) AND c.arquivada = 0 AND ${A_VISTA} AND ${NAO_LIDA} ${perfilId ? 'AND p.id = ?' : ''}`,
  perfilId ? [perfilId] : []
).n;

export function listarConversas({ perfilId = null, pasta = 'todas', filtro = 'todas', busca = '', limite = 1000 } = {}) {
  const where = [FILTROS[filtro] || FILTROS.todas, 'c.ultima_em IS NOT NULL', 'p.ativo = 1 AND perfil_ok(p.id)'];
  const valores = [];
  if (PASTAS.includes(pasta)) { where.push('c.pasta = ?'); valores.push(pasta); } else where.push(A_VISTA);
  if (perfilId) { where.push('c.perfil_id = ?'); valores.push(perfilId); }
  const termo = String(busca || '').trim();
  if (termo) {
    const like = `%${termo.replace(/[%_]/g, '')}%`;
    where.push(`(k.username LIKE ? OR k.nome LIKE ? OR l.name LIKE ? OR EXISTS (SELECT 1 FROM ig_mensagens m WHERE m.conversa_id = c.id AND (m.texto LIKE ? OR m.transcricao LIKE ?)))`);
    valores.push(like, like, like, like, like);
  }
  const linhas = all(
    `SELECT c.*, p.username AS perfil_username, k.username, k.nome, k.foto_local,
            l.name AS lead_nome, l.phone AS lead_telefone, s.name AS etapa_nome, s.color AS etapa_cor, s.kind AS etapa_tipo,
            ia.status AS ia_status, ia.motivo AS ia_motivo, ia.tipo_contato AS ia_tipo,
            (SELECT count(*) FROM ig_ia_sugestoes sg WHERE sg.conversa_id = c.id AND sg.status = 'pendente') AS sugestoes
       FROM ig_conversas c
       JOIN ig_perfis p ON p.id = c.perfil_id
       LEFT JOIN ig_contatos k ON k.perfil_id = c.perfil_id AND k.igsid = c.igsid
       LEFT JOIN leads l ON l.id = c.lead_id
       LEFT JOIN stages s ON s.id = l.stage_id
       LEFT JOIN ig_ia ia ON ia.conversa_id = c.id
      WHERE ${where.join(' AND ')}
      ORDER BY c.fixada DESC, c.ultima_em DESC LIMIT ?`,
    [...valores, limite]
  );
  const arquivadas = get(`SELECT count(*) AS n FROM ig_conversas c JOIN ig_perfis p ON p.id = c.perfil_id WHERE c.arquivada = 1 AND p.ativo = 1 AND perfil_ok(p.id) ${perfilId ? 'AND c.perfil_id = ?' : ''}`, perfilId ? [perfilId] : []).n;
  const pastas = Object.fromEntries(['todas', ...PASTAS].map((x) => [x, { total: 0, nao_lidas: 0 }]));
  for (const x of all(
    `SELECT c.pasta, count(*) AS total, sum(${NAO_LIDA}) AS nao_lidas, sum(${A_VISTA}) AS a_vista, sum(${A_VISTA} AND ${NAO_LIDA}) AS nao_lidas_a_vista FROM ig_conversas c JOIN ig_perfis p ON p.id = c.perfil_id
      WHERE c.arquivada = 0 AND c.ultima_em IS NOT NULL AND p.ativo = 1 AND perfil_ok(p.id) ${perfilId ? 'AND c.perfil_id = ?' : ''} GROUP BY c.pasta`,
    perfilId ? [perfilId] : []
  )) {
    pastas[x.pasta] = { total: x.total, nao_lidas: x.nao_lidas };
    pastas.todas.total += x.a_vista;
    pastas.todas.nao_lidas += x.nao_lidas_a_vista;
  }
  return { conversas: linhas.map(conversaParaTela), arquivadas, pastas };
}

function conversaParaTela(c) {
  return {
    id: c.id, perfil_id: c.perfil_id, perfil_username: c.perfil_username, igsid: c.igsid,
    username: c.username || null, nome: c.nome || c.lead_nome || null, foto: Boolean(c.foto_local),
    lead_id: c.lead_id, lead_nome: c.lead_nome || null, lead_telefone: c.lead_telefone || null,
    etapa: c.lead_id ? { nome: c.etapa_nome, cor: c.etapa_cor, tipo: c.etapa_tipo } : null,
    ultima_em: c.ultima_em, ultima_previa: c.ultima_previa, ultima_minha: Boolean(c.ultima_minha), ultima_dele_em: c.ultima_dele_em,
    nao_lidas: c.nao_lidas, marcada_nao_lida: Boolean(c.marcada_nao_lida), arquivada: Boolean(c.arquivada), fixada: Boolean(c.fixada),
    aguardando: Boolean(c.aguardando_desde) || c.ia_status === 'aguardando_humano', aguardando_nota: c.aguardando_nota,
    pasta: c.pasta, historico: { completo: Boolean(c.historico_em), tem_mais: Boolean(c.thread_id && (c.historico_cursor || !c.historico_em)) }, ia_status: c.ia_status || null, ia_motivo: c.ia_motivo || null, ia_tipo: c.ia_tipo || null, sugestoes: c.sugestoes || 0,
  };
}

export function conversaCompleta(conversaId) {
  const c = get(
    `SELECT c.*, p.username AS perfil_username, k.username, k.nome, k.foto_local,
            l.name AS lead_nome, l.phone AS lead_telefone, s.name AS etapa_nome, s.color AS etapa_cor, s.kind AS etapa_tipo,
            ia.status AS ia_status, ia.motivo AS ia_motivo, ia.tipo_contato AS ia_tipo,
            (SELECT count(*) FROM ig_ia_sugestoes sg WHERE sg.conversa_id = c.id AND sg.status = 'pendente') AS sugestoes
       FROM ig_conversas c JOIN ig_perfis p ON p.id = c.perfil_id
       LEFT JOIN ig_contatos k ON k.perfil_id = c.perfil_id AND k.igsid = c.igsid
       LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN stages s ON s.id = l.stage_id
       LEFT JOIN ig_ia ia ON ia.conversa_id = c.id
      WHERE c.id = ?`,
    [conversaId]
  );
  if (!c) throw new ErroHttp(404, 'Conversa não encontrada');
  return conversaParaTela(c);
}

export function mensagemParaTela(m) {
  const anexos = lerJson(m.anexos, []).map((a, i) => ({ indice: i, tipo: a.tipo, mime: a.mime || null, nome: a.nome || null, tamanho: a.tamanho || null, pronto: Boolean(a.local), sem_midia: !a.local && !(a.tipo === 'compartilhamento' ? a.previa : a.url), erro: a.erro || null, link: a.tipo === 'compartilhamento' ? a.url : null }));
  return {
    id: m.id, mid: m.mid, de_mim: Boolean(m.de_mim), tipo: m.tipo, texto: m.texto, anexos,
    story: m.story_url || m.story_local ? { pronto: Boolean(m.story_local) } : null,
    resposta_mid: m.resposta_mid, reacoes: lerJson(m.reacoes, null), origem: m.origem, enviado_por: m.enviado_por_nome || null,
    status: m.status, transcricao: m.transcricao || null, timestamp: m.timestamp,
  };
}

export function mensagensDaConversa(conversaId, { antes = null, limite = 80 } = {}) {
  obterConversa(conversaId);
  const linhas = all(
    `SELECT * FROM (SELECT m.*, u.name AS enviado_por_nome FROM ig_mensagens m LEFT JOIN users u ON u.id = m.enviado_por
        WHERE m.conversa_id = ? ${antes ? 'AND m.timestamp < ?' : ''} ORDER BY m.timestamp DESC, m.id DESC LIMIT ?)
      ORDER BY timestamp ASC, id ASC`,
    antes ? [conversaId, antes, limite + 1] : [conversaId, limite + 1]
  );
  const temMais = linhas.length > limite; // abrir a conversa não a marca como lida: só responder (a mesma regra do WhatsApp)
  return { mensagens: (temMais ? linhas.slice(1) : linhas).map(mensagemParaTela), tem_mais: temMais };
}

/** Arquivar, fixar, marcar não lida, aguardando minha resposta */
export function definirEstado(conversaId, mudanca = {}) {
  const c = obterConversa(conversaId);
  const sets = {};
  if (mudanca.arquivada !== undefined) sets.arquivada = mudanca.arquivada ? 1 : 0;
  if (mudanca.fixada !== undefined) sets.fixada = mudanca.fixada ? 1 : 0;
  if (mudanca.nao_lida !== undefined) {
    sets.marcada_nao_lida = mudanca.nao_lida ? 1 : 0;
    if (!mudanca.nao_lida) sets.nao_lidas = 0;
  }
  if (mudanca.aguardando !== undefined) {
    sets.aguardando_desde = mudanca.aguardando ? c.aguardando_desde || agora() : null;
    sets.aguardando_nota = mudanca.aguardando ? String(mudanca.nota || '').slice(0, 300) || null : null;
    if (!mudanca.aguardando) run("UPDATE ig_ia SET status = 'humano', motivo = 'Equipe marcou como resolvido', proxima_em = NULL WHERE conversa_id = ? AND status = 'aguardando_humano'", [conversaId]);
  }
  if (!Object.keys(sets).length) return conversaCompleta(conversaId);
  run(`UPDATE ig_conversas SET ${Object.keys(sets).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(sets), conversaId]);
  if (c.lead_id && mudanca.aguardando === false) run("UPDATE leads SET waiting_since = NULL, waiting_note = NULL, updated_at = ? WHERE id = ? AND waiting_note LIKE 'IA (Instagram)%'", [agora(), c.lead_id]);
  emitir('instagram', { conversa: conversaId });
  return conversaCompleta(conversaId);
}

// ------------------------------------------------------------------ leads

/** Nome para o lead: nome do perfil, senão o @ */
function nomeDoContato(c) {
  const k = get('SELECT username, nome FROM ig_contatos WHERE perfil_id = ? AND igsid = ?', [c.perfil_id, c.igsid]);
  return { nome: k?.nome || (k?.username ? `@${k.username}` : null), username: k?.username || null };
}

/**
 * Liga a conversa a um lead. Sem telefone: cria o lead (origem Instagram). Com telefone: usa o lead que já tem o mesmo
 * telefone (com e sem o 9º dígito) ou cria um novo — as conversas do WhatsApp desse telefone se ligam sozinhas.
 * dados: { telefone, nome, extra } · Devolve { leadId, novo }.
 */
// O lead do Direct entra sempre no ambiente dono do perfil do Instagram (onde a Alice dele atende)
export function ligarAoLead(conversaId, opcoes = {}) {
  const c = obterConversa(conversaId);
  return noAmbiente(donoDoPerfil(c.perfil_id), () => ligarAoLeadNoDono(conversaId, opcoes));
}

function ligarAoLeadNoDono(conversaId, { telefone = null, nome = null, extra = {}, userId = null, origemEvento = 'manual' } = {}) {
  const c = obterConversa(conversaId);
  const perfil = obterPerfil(c.perfil_id);
  const contato = nomeDoContato(c);
  const phone = telefone ? normalizarTelefone(telefone) : null;
  const infoIg = { username: contato.username, igsid: c.igsid, perfil: perfil.username, perfil_id: perfil.id, conversa_id: c.id };
  return tx(() => {
    let leadId = c.lead_id || (phone ? encontrarExistente({ phone, email: null }) : null);
    let novo = false;
    if (leadId) {
      const atual = get('SELECT extra, phone, name FROM leads WHERE id = ?', [leadId]);
      const ex = lerJson(atual?.extra, {}) || {};
      const novoExtra = { ...ex, instagram: { ...(ex.instagram || {}), ...infoIg }, ...Object.fromEntries(Object.entries(extra || {}).filter(([k]) => ex[k] === undefined)) };
      run('UPDATE leads SET extra = ?, phone = COALESCE(phone, ?), name = COALESCE(name, ?), updated_at = ? WHERE id = ?', [
        JSON.stringify(novoExtra), phone, nome || contato.nome, agora(), leadId,
      ]);
      if (phone && !atual?.phone) {
        // Telefone novo no lead: liga as conversas do WhatsApp desse número
        import('../whatsapp/ligacao.js').then(({ ligarConversasDoLead }) => ligarConversasDoLead(leadId, phone)).catch(() => {});
      }
      registrarEvento({ leadId, userId, type: 'instagram_ligado', data: { perfil: perfil.username, username: contato.username, origem: origemEvento } });
    } else {
      leadId = criarLead({ name: nome || contato.nome, phone, source: 'instagram', extra: { instagram: infoIg, ...(extra || {}) } }, { userId });
      novo = true;
    }
    run('UPDATE ig_conversas SET lead_id = ? WHERE id = ?', [leadId, c.id]);
    // Mensagens nossas já trocadas contam como contato com o lead (follow-up e estatísticas)
    const ultimaNossa = get('SELECT max(timestamp) AS t FROM ig_mensagens WHERE conversa_id = ? AND de_mim = 1', [c.id])?.t;
    if (ultimaNossa) registrarContatoLead(leadId, ultimaNossa);
    emitir('instagram', { conversa: c.id });
    emitir('leads', { lead: leadId });
    return { leadId, novo };
  });
}

/** Ficha do contato para o painel lateral (dados do Instagram, lead, origem) */
export function dadosDoContato(conversaId) {
  const c = conversaCompleta(conversaId);
  const k = get('SELECT k.verificado, k.atualizado_em FROM ig_contatos k JOIN ig_conversas c ON c.perfil_id = k.perfil_id AND c.igsid = k.igsid WHERE c.id = ?', [conversaId]);
  const midias = all("SELECT id, tipo, anexos, story_local, timestamp FROM ig_mensagens WHERE conversa_id = ? AND (anexos <> '[]' OR story_local IS NOT NULL) ORDER BY timestamp DESC LIMIT 30", [conversaId])
    .map((m) => ({ id: m.id, tipo: m.tipo, timestamp: m.timestamp, anexos: lerJson(m.anexos, []).map((a, i) => ({ indice: i, tipo: a.tipo, pronto: Boolean(a.local) })), story: Boolean(m.story_local) }));
  return {
    conversa: c,
    contato: k ? { verificado: Boolean(k.verificado), atualizado_em: k.atualizado_em } : null,
    midias,
    total_mensagens: get('SELECT count(*) AS n FROM ig_mensagens WHERE conversa_id = ?', [conversaId]).n,
  };
}

// ------------------------------------------------------------------ reconhecer pelo @

/** @ dentro de uma resposta: "@fulano", "instagram.com/fulano?x=1" ou só "fulano" (null se não parece um @) */
export function arrobaDoTexto(texto) {
  const t = String(texto || '').trim().toLowerCase();
  const u = (t.match(/instagram\.com\/([\w.]+)/) || t.match(/@\s*([\w.]+)/) || t.match(/^([\w.]+)$/))?.[1]?.replace(/\.+$/, '');
  return u && u.length >= 2 && u.length <= 30 ? u : null;
}

/** Lead (o mais recente) que informou este @ no formulário do Yay! Forms */
function leadPeloArroba(username) {
  const alvo = String(username || '').toLowerCase();
  if (!alvo) return null;
  const candidatos = all("SELECT id, extra FROM leads WHERE extra LIKE ? AND json_type(extra, '$.respostas') = 'array' AND amb_ok(ambiente_id) ORDER BY created_at DESC LIMIT 50", [`%${alvo}%`]);
  return candidatos.find((l) => lerJson(l.extra, {}).respostas.some((r) => /insta|@/i.test(r?.titulo || r?.pergunta || '') && arrobaDoTexto(r?.valor || r?.resposta) === alvo))?.id || null;
}

/** Quem está no Direct já preencheu o formulário com este @? Então a conversa fica ligada ao lead dele. Devolve o id do lead ou null. */
export function reconhecerPeloArroba(conversaId) {
  const c = obterConversa(conversaId);
  if (c.lead_id) return c.lead_id;
  const { username } = nomeDoContato(c);
  return noAmbiente(donoDoPerfil(c.perfil_id), () => {
    const leadId = leadPeloArroba(username);
    if (!leadId) return null;
    run('UPDATE ig_conversas SET lead_id = ? WHERE id = ?', [leadId, conversaId]);
    return ligarAoLeadNoDono(conversaId, { origemEvento: 'arroba' }).leadId;
  });
}

/** Lead novo do formulário: liga às conversas do Direct que a pessoa já tinha (pode ser uma em cada perfil) */
export function ligarConversaDoFormulario(leadId) {
  const extra = lerJson(get('SELECT extra FROM leads WHERE id = ?', [leadId])?.extra, {});
  const arrobas = (Array.isArray(extra?.respostas) ? extra.respostas : []).filter((r) => /insta|@/i.test(r?.titulo || r?.pergunta || '')).map((r) => arrobaDoTexto(r?.valor || r?.resposta)).filter(Boolean);
  for (const u of new Set(arrobas)) {
    for (const c of all('SELECT c.id FROM ig_conversas c JOIN ig_contatos k ON k.perfil_id = c.perfil_id AND k.igsid = c.igsid WHERE lower(k.username) = ? AND c.lead_id IS NULL', [u])) reconhecerPeloArroba(c.id);
  }
}

/** Encontra a conversa do Instagram ligada a um lead (para abrir a partir do kanban) */
export function conversasDoLead(leadId) {
  return all('SELECT c.id, c.perfil_id, p.username AS perfil_username, c.ultima_em FROM ig_conversas c JOIN ig_perfis p ON p.id = c.perfil_id WHERE c.lead_id = ? AND perfil_ok(p.id) ORDER BY c.ultima_em DESC', [leadId]);
}
