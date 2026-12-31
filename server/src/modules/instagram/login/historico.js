// Histórico do Direct: traz as conversas e as mensagens dos últimos N dias (Ajustes, 90 de fábrica), aos poucos e em segundo
// plano, para não parecer robô nem atrasar as mensagens novas. Primeiro as listas das pastas; depois a primeira página de
// cada conversa (que também completa fotos, áudios e posts guardados só como aviso); por fim o que faltar para trás.
import { get, run, agora } from '../../../db.js';
import { lerEstado, salvarEstado } from '../../../estado.js';
import { emitir } from '../../../tempoReal.js';
import { obterPerfil, registrar } from '../perfis.js';
import { lerConfig } from '../config.js';
import { PASTAS, reconhecerPeloArroba } from '../direct.js';
import { pedir, sessaoDoPerfil, tratarErro, abrirConversaDaCaixa, gravarMensagens, naoAbriu, foraDoAr, ErroMotor } from './index.js';

const LISTAS = ['principal', 'solicitacoes', 'ocultas']; // a principal traz também a Geral
const PAUSA_MS = [6000, 14000]; // entre um pedido e outro
const MAX_PAGINAS_LISTA = 50; // 1.000 conversas por pasta

const chave = (perfilId) => `instagram_historico_${perfilId}`;
const limiteIso = () => new Date(Date.now() - lerConfig().historico_dias * 86400000).toISOString();
const isoDeMicro = (us) => new Date(Math.floor(Number(us) / 1000)).toISOString();
const maisAntiga = (lista, campo) => Math.min(...lista.map((x) => Number(x[campo]) || Infinity));

/** Estado do histórico, recomeçando de onde dá quando alguém pede mais dias nos Ajustes */
function estadoAtual(perfilId) {
  const e = lerEstado(chave(perfilId)) || {};
  const { historico_dias: dias } = lerConfig();
  if (e.dias >= dias) return e;
  run('UPDATE ig_conversas SET historico_em = NULL WHERE perfil_id = ? AND historico_cursor IS NOT NULL', [perfilId]);
  return salvarEstado(chave(perfilId), { dias, listas: {}, concluido_em: null });
}

/** Para a tela: { dias, concluido_em, feitas, total } */
export function situacaoDoHistorico(perfilId) {
  const e = lerEstado(chave(perfilId)) || {};
  const n = get('SELECT count(*) AS total, count(historico_em) AS feitas FROM ig_conversas WHERE perfil_id = ? AND thread_id IS NOT NULL', [perfilId]);
  return { dias: lerConfig().historico_dias, concluido_em: e.concluido_em || null, feitas: n.feitas, total: n.total };
}

/** Uma página da lista de uma pasta: cria as conversas que ainda não estavam no CRM */
async function lerLista(perfil, sessao, pasta, lista = {}) {
  let r;
  try {
    r = await pedir('inbox', { ...sessao, pasta, cursor: lista.cursor || null });
  } catch (err) {
    if (!naoAbriu(err)) throw err;
    return { ...lista, pronta: true, erro: String(err.message).slice(0, 200) }; // a busca normal avisa se a pasta não abre
  }
  const threads = r.threads || [];
  for (const t of threads) {
    const conversa = await abrirConversaDaCaixa(perfil, t, pasta, r.meu_pk);
    if (!conversa) continue;
    if (!conversa.sync_em) {
      gravarMensagens(perfil, conversa, t.itens || [], r.meu_pk, { historico: true });
      run('UPDATE ig_conversas SET sync_em = ? WHERE id = ?', [isoDeMicro(t.ultima_us), conversa.id]);
    }
  }
  const paginas = (lista.paginas || 0) + 1;
  const passouDoLimite = threads.length > 0 && isoDeMicro(maisAntiga(threads, 'ultima_us')) < limiteIso();
  return { cursor: r.cursor || null, paginas, pronta: !r.cursor || !threads.length || passouDoLimite || paginas >= MAX_PAGINAS_LISTA };
}

/** Uma página de mensagens de uma conversa, continuando de onde parou. Devolve { novas, tem_mais }. */
export async function lerPagina(perfil, conversa) {
  const r = await pedir('mensagens', { ...sessaoDoPerfil(perfil.id), thread_id: conversa.thread_id, cursor: conversa.historico_cursor || null });
  const itens = r.itens || [];
  const novas = gravarMensagens(perfil, conversa, itens, r.meu_pk, { historico: true });
  const cursor = itens.length && r.cursor !== conversa.historico_cursor ? r.cursor || null : null;
  const acabou = !cursor || isoDeMicro(maisAntiga(itens, 'timestamp_us')) < limiteIso();
  run('UPDATE ig_conversas SET historico_cursor = ?, historico_em = COALESCE(historico_em, ?) WHERE id = ?', [cursor, acabou ? agora() : null, conversa.id]);
  emitir('instagram', { conversa: conversa.id });
  return { novas, tem_mais: Boolean(cursor) };
}

/**
 * Confere uma conversa antes da primeira resposta da Alice: lê para trás até ter certeza de que é (ou não é) contato novo.
 * parar(conversa) diz quando já dá para decidir. Devolve false se o Instagram não deixou conferir.
 */
export async function conferirConversa(conversaId, parar, maxPaginas = 5) {
  for (let i = 0; ; i++) {
    const conversa = get('SELECT * FROM ig_conversas WHERE id = ?', [conversaId]);
    if (!conversa.thread_id || conversa.historico_em || parar(conversa)) return true;
    if (i >= maxPaginas || foraDoAr(conversa.perfil_id)) return false;
    try {
      await lerPagina(obterPerfil(conversa.perfil_id), conversa);
    } catch (err) {
      if (!(err instanceof ErroMotor)) throw err;
      if (!naoAbriu(err)) tratarErro(conversa.perfil_id, err, 'conferência da conversa');
      return false;
    }
  }
}

/** Um pedido do histórico, se houver o que buscar e já tiver passado a pausa */
export async function passoDoHistorico(perfilId, agoraMs = Date.now()) {
  const e = estadoAtual(perfilId);
  if (e.concluido_em && !get('SELECT 1 AS ok FROM ig_conversas WHERE perfil_id = ? AND historico_em IS NULL AND thread_id IS NOT NULL LIMIT 1', [perfilId])) return;
  if (e.proxima_em && new Date(e.proxima_em).getTime() > agoraMs) return;
  const perfil = obterPerfil(perfilId);
  const pausa = PAUSA_MS[0] + Math.random() * (PAUSA_MS[1] - PAUSA_MS[0]);
  salvarEstado(chave(perfilId), { proxima_em: new Date(agoraMs + pausa).toISOString() });
  try {
    const pasta = LISTAS.find((p) => !e.listas?.[p]?.pronta);
    if (pasta) {
      const lista = await lerLista(perfil, sessaoDoPerfil(perfilId), pasta, e.listas?.[pasta]);
      salvarEstado(chave(perfilId), { listas: { ...e.listas, [pasta]: lista } });
      emitir('instagram', { perfil: perfilId, conversas: true });
      return;
    }
    // Quem ainda não teve nenhuma página lida vem antes; depois, as mais recentes. As ocultas ficam por último.
    const conversa = get(
      "SELECT * FROM ig_conversas WHERE perfil_id = ? AND historico_em IS NULL AND thread_id IS NOT NULL ORDER BY pasta = 'ocultas', historico_cursor IS NOT NULL, ultima_em DESC LIMIT 1",
      [perfilId]
    );
    if (conversa) {
      try {
        await lerPagina(perfil, conversa);
      } catch (err) {
        if (!naoAbriu(err)) throw err;
        run('UPDATE ig_conversas SET historico_em = ?, historico_cursor = NULL WHERE id = ?', [agora(), conversa.id]); // esta não abre: segue para a próxima
      }
      reconhecerPeloArroba(conversa.id);
      emitir('instagram', { login: true });
      return;
    }
    salvarEstado(chave(perfilId), { concluido_em: agora() });
    const n = get('SELECT count(*) AS conversas, (SELECT count(*) FROM ig_mensagens m JOIN ig_conversas x ON x.id = m.conversa_id WHERE x.perfil_id = ?1) AS mensagens FROM ig_conversas WHERE perfil_id = ?1', [perfilId]);
    const pastas = PASTAS.map((p) => `${p} ${get('SELECT count(*) AS n FROM ig_conversas WHERE perfil_id = ? AND pasta = ?', [perfilId, p]).n}`).join(', ');
    registrar(perfilId, 'direct', `Histórico de ${e.dias} dias pronto: ${n.conversas} conversa(s) (${pastas}), ${n.mensagens} mensagem(ns)`);
    emitir('instagram', { login: true });
  } catch (err) {
    if (!(err instanceof ErroMotor)) throw err;
    tratarErro(perfilId, err, 'histórico');
  }
}
