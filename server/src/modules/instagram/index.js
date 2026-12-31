// Módulo Instagram.
//  - Direct dentro do CRM (como o WhatsApp), pela sessão do Instagram aberta na aba Conectar (login/), com a Alice (SDR) e
//    a assistente pessoal de cada usuário
//  - Estatísticas opcionais pela API da Meta (meta.js): desempenho, publicações, comentários, anúncios e relatórios da IA
// Rotas em /api/instagram (com login e permissões). Tirar este módulo da lista não quebra nada.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { get, agora } from '../../db.js';
import { ambienteAtual, perfilNoContexto } from '../../ambiente.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { aoAcontecer } from '../../ganchos.js';
import { emitir } from '../../tempoReal.js';
import { receberCorpo } from '../../upload.js';
import { enviarArquivoSeguro } from '../../arquivos.js';
import { ErroHttp, idValido, criarRota } from '../../util.js';
import { exigirLogin, exigirAdmin, exigirPermissao } from '../auth/middleware.js';
import { ErroIA } from '../ia/cliente.js';
import { MODELOS } from '../ia/config.js';
import { lerConfig, configPublica, salvarAjustes, validarAlice } from './config.js';
import { ErroMeta } from './graph.js';
import {
  perfisAtivos, perfilPublico, obterPerfil, atualizarPerfil, ultimosRegistros, perfilPausado, configDoPerfil, registrar,
  tokenDaPagina, tokenUsuario, arquivoFotoPerfil, ajustesDaAlice,
} from './perfis.js';
import * as login from './login/index.js';
import * as navegador from './login/navegador.js';
import * as meta from './meta.js';
import * as direct from './direct.js';
import * as sdr from './sdr.js';
import * as metricas from './metricas.js';
import * as comentarios from './comentarios.js';
import * as anuncios from './anuncios.js';
import * as desempenho from './desempenho.js';
import * as relatorios from './relatorios.js';
import { registrarFerramentasInstagram, contadores } from './agente.js';

const MAX_ARQUIVO = 25 * 1024 * 1024;
let relogio = null;
const rodando = new Set();

const rota = criarRota('instagram', [ErroIA, ErroMeta], { mensagemSimples: false });

const id = (req, nome = 'id') => {
  const v = idValido(req.params[nome]);
  if (!v) throw new ErroHttp(400, 'Identificador inválido');
  return v;
};

function enviarArquivoLocal(res, caminho, mime = null, { download = false } = {}) {
  if (!caminho || !fs.existsSync(caminho)) return res.status(404).json({ erro: 'Arquivo não encontrado' });
  // Sem tipo informado (fotos e miniaturas): o navegador deduz pela extensão, sempre como imagem isolada
  const tipo = mime || ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[path.extname(caminho).toLowerCase()] || null);
  return enviarArquivoSeguro(res, caminho, { mime: tipo, nome: path.basename(caminho), download, cache: 'private, max-age=86400' });
}

/** Recebe um arquivo no corpo do pedido (até 25 MB) e devolve o caminho temporário */
async function receberArquivo(req) {
  const ext = path.extname(String(req.query.nome || '')).slice(0, 6).replace(/[^.\w]/g, '');
  const destino = path.join(os.tmpdir(), `crm-ig-${process.pid}-${crypto.randomUUID()}${ext}`);
  await receberCorpo(req, destino, { max: MAX_ARQUIVO, mensagem: 'Arquivo grande demais (o Instagram aceita até 25 MB)' });
  return { caminho: destino, mime: String(req.query.mime || 'application/octet-stream').slice(0, 100), nome: String(req.query.nome || 'arquivo').slice(0, 200) };
}

// ------------------------------------------------------------------ tarefas em segundo plano

async function tarefa(chave, fn) {
  if (rodando.has(chave)) return null;
  rodando.add(chave);
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof ErroMeta) && !(err instanceof ErroHttp)) console.error(`[instagram] ${chave}:`, err.message);
    return null;
  } finally {
    rodando.delete(chave);
  }
}

const passou = (iso, ms) => !iso || Date.now() - new Date(iso).getTime() >= ms;

/** Perfis que acabaram de ganhar estatísticas: primeira coleta de cada um e os anúncios */
async function primeiraColeta(perfis) {
  for (const p of perfis) {
    await tarefa(`${p}:coleta`, async () => {
      await metricas.coletarTudo(p, { tudo: true });
      await metricas.completarHistoricoDaConta(p);
    });
  }
  if (perfis.length) await tarefa('anuncios', () => anuncios.sincronizarAnuncios());
}

/** Procura as Páginas dos perfis conectados no token da Meta e faz a primeira coleta das que apareceram */
const ligarEstatisticas = async () => primeiraColeta(await meta.ligarEstatisticas());

/** Instante de hoje (no fuso do CRM) em que a coleta diária deve rodar */
function horaDaColetaHoje(cfg) {
  const hoje = metricas.diaNoFuso();
  const [h, m] = String(cfg.coleta_hora || '04:30').split(':').map(Number);
  return metricas.inicioDoDia(hoje) + (h * 60 + m) * 60000;
}

export async function ciclo() {
  const cfg = lerConfig();
  for (const p of perfisAtivos()) {
    if (perfilPausado(p) || !tokenDaPagina(p)) continue;
    // Stories: a cada hora (somem em 24 h)
    if (p.sync_conta_em && passou(p.sync_stories_em, 60 * 60000)) tarefa(`${p.id}:stories`, () => metricas.coletarStories(p.id));
    // Comentários: a cada N minutos, se ligado
    if (cfg.comentarios_ativo && passou(p.sync_comentarios_em, cfg.comentarios_intervalo_min * 60000)) tarefa(`${p.id}:comentarios`, () => comentarios.sincronizarComentarios(p.id));
    // Coleta diária (no horário configurado) ou a primeira de todas
    const hora = horaDaColetaHoje(cfg);
    const devida = !p.sync_conta_em || (Date.now() >= hora && new Date(p.sync_conta_em).getTime() < hora);
    if (devida) tarefa(`${p.id}:coleta`, () => metricas.coletarTudo(p.id));
    // Histórico antigo da conta e números das publicações antigas: um lote por hora até completar
    else if (passou(lerEstado(`instagram_backfill_${p.id}`).em, 60 * 60000)) {
      tarefa(`${p.id}:backfill`, async () => {
        salvarEstado(`instagram_backfill_${p.id}`, { em: agora() });
        if (!p.conta_backfill_ok) await metricas.completarHistoricoDaConta(p.id);
        await metricas.completarMetricasAntigas(p.id);
      });
    }
  }
  // Anúncios: uma vez por dia, depois da coleta
  const estado = lerEstado('instagram');
  const comToken = Boolean(tokenUsuario()) && perfisAtivos().length > 0;
  if (cfg.anuncios_ativo && comToken && Date.now() >= horaDaColetaHoje(cfg) && passou(estado.anuncios_em, 20 * 3600000)) {
    tarefa('anuncios', async () => {
      salvarEstado('instagram', { anuncios_em: agora() });
      await anuncios.sincronizarAnuncios();
    });
  }
  // Acesso às Páginas: renovado uma vez por dia
  if (comToken && passou(estado.acessos_em, 24 * 3600000)) {
    tarefa('acessos', async () => {
      salvarEstado('instagram', { acessos_em: agora() });
      await ligarEstatisticas();
    });
  }
  relatorios.verificarSemanal();
}

// ------------------------------------------------------------------ rotas

export default {
  name: 'instagram',
  register(app) {
    // Ganchos: Alice no Direct, ela para quando a equipe fala, e (opcional) a IA do WhatsApp continua o lead
    aoAcontecer('instagram:recebida', (d) => sdr.aoReceber(d));
    aoAcontecer('instagram:humana', (d) => sdr.aoMensagemHumana(d));
    aoAcontecer('instagram:lead_whatsapp', async ({ leadId }) => {
      const { aoReceberLeadInstagram } = await import('../ia/motor.js');
      aoReceberLeadInstagram({ leadId });
    });
    // Lead novo do formulário que já conversava no Direct: liga as duas pontas pelo @
    aoAcontecer('yayforms:lead', ({ leadId } = {}) => leadId && direct.ligarConversaDoFormulario(leadId));
    // A Alice começou a atender o lead no WhatsApp: no Direct ela para (um canal só)
    aoAcontecer('ia:atende_no_whatsapp', ({ leadId }) => sdr.aoAtenderNoWhatsapp(leadId));
    // Perfil conectado: se já existe o token da Meta, as estatísticas dele ligam sozinhas
    aoAcontecer('instagram:conectado', () => tarefa('acessos', ligarEstatisticas));
    registrarFerramentasInstagram();

    const r = Router();
    r.use(exigirLogin);
    const algumInstagram = exigirPermissao('instagram', 'instagram_desempenho', 'instagram_comentarios');
    const verDirect = exigirPermissao('instagram');
    const responder = exigirPermissao('instagram_responder');
    const verDesempenho = exigirPermissao('instagram_desempenho');
    const verComentarios = exigirPermissao('instagram_comentarios');

    // Ambientes: cada perfil tem um ambiente dono e pode ser liberado para outros. Qualquer pedido que cite um perfil,
    // conversa, sugestão, mídia, comentário, publicação ou relatório de perfil que o ambiente ativo não usa → 404.
    const PERFIL_DE = [
      [/^\/perfis\/(\d+)(\/|$)/, (v) => v],
      [/^\/conversas\/(\d+)(\/|$)/, (v) => get('SELECT perfil_id FROM ig_conversas WHERE id = ?', [v])?.perfil_id],
      [/^\/sugestoes\/(\d+)(\/|$)/, (v) => get('SELECT c.perfil_id FROM ig_ia_sugestoes s JOIN ig_conversas c ON c.id = s.conversa_id WHERE s.id = ?', [v])?.perfil_id],
      [/^\/midia\/(\d+)(\/|$)/, (v) => get('SELECT c.perfil_id FROM ig_mensagens m JOIN ig_conversas c ON c.id = m.conversa_id WHERE m.id = ?', [v])?.perfil_id],
      [/^\/comentarios\/([^/]+)\/(responder|direct|ocultar)$/, (v) => get('SELECT perfil_id FROM ig_comentarios WHERE id = ?', [decodeURIComponent(v)])?.perfil_id],
      [/^\/posts\/([^/]+)(\/|$)/, (v) => get('SELECT perfil_id FROM ig_posts WHERE id = ?', [decodeURIComponent(v)])?.perfil_id],
    ];
    r.use((req, res, next) => {
      if (!ambienteAtual()) return next();
      const citados = [req.query?.perfil, req.body?.perfil_id].map((v) => idValido(v)).filter(Boolean);
      for (const [re, achar] of PERFIL_DE) {
        const m = req.path.match(re);
        if (m && !(req.path === '/perfis' || /^\/comentarios\/(lidos|sincronizar)$/.test(req.path))) {
          const perfil = achar(m[1]);
          if (perfil === undefined || perfil === null) {
            // Sem dono conhecido: deixa a rota responder (404 dela) só quando o ambiente vê todos os perfis
            if (re !== PERFIL_DE[0][0]) return res.status(404).json({ erro: 'Não encontrado neste ambiente' });
          } else citados.push(Number(perfil));
        }
      }
      if (citados.some((p) => !perfilNoContexto(p))) return res.status(404).json({ erro: 'Este perfil do Instagram não está liberado para este ambiente' });
      return next();
    });

    // ---------------------------------------------------------------- aba Conectar (administrador)
    r.get('/conexao', exigirAdmin, rota((req, res) => res.json({
      perfis: perfisAtivos().map((p) => ({ ...perfilPublico(p), login: login.situacao(p.id) })),
      estatisticas: meta.situacao(), entrada: navegador.estado(req.user.id), registro: ultimosRegistros(40),
    })));
    // Entrar com @ e senha num navegador temporário da VPS (login/navegador.js)
    r.post('/entrada', exigirAdmin, rota((req, res) => res.status(202).json(navegador.entrar(req.user.id, req.body))));
    r.delete('/entrada', exigirAdmin, rota(async (req, res) => res.json(await navegador.cancelar(req.user.id))));
    r.get('/entrada/tela', exigirAdmin, rota(async (req, res) => {
      const jpg = await navegador.quadro(req.user.id);
      res.set('Cache-Control', 'no-store').type('image/jpeg').send(jpg);
    }));
    r.post('/entrada/acao', exigirAdmin, rota(async (req, res) => { await navegador.acao(req.user.id, req.body); res.json({ ok: true }); }));
    // Plano B: a sessão copiada do navegador da pessoa
    r.post('/entrada/cookies', exigirAdmin, rota(async (req, res) => res.json({ perfil_id: await login.conectar({ cookies: req.body?.cookies }) })));
    r.put('/token', exigirAdmin, rota(async (req, res) => {
      const ligados = await meta.guardarToken(req.body?.token);
      primeiraColeta(ligados);
      res.json({ ligados: ligados.length });
    }));
    r.delete('/token', exigirAdmin, rota((req, res) => { meta.removerToken(); res.json({ ok: true }); }));
    r.delete('/perfis/:id', exigirAdmin, rota(async (req, res) => { await login.desconectar(id(req)); res.json({ ok: true }); }));
    // Ajustes da Alice que valem neste perfil (só dele ou os gerais)
    r.get('/perfis/:id/alice', exigirAdmin, rota((req, res) => {
      const p = obterPerfil(id(req));
      res.json({ propria: Boolean(configDoPerfil(p).alice), alice: validarAlice({}, ajustesDaAlice(p)) });
    }));
    r.patch('/perfis/:id', exigirAdmin, rota((req, res) => {
      const p = obterPerfil(id(req));
      const b = req.body || {};
      const campos = {};
      if (b.alice_ativa !== undefined) campos.alice_ativa = b.alice_ativa ? 1 : 0;
      const config = configDoPerfil(p);
      if (b.config !== undefined) config.utm_contem = String(b.config.utm_contem || '').slice(0, 200);
      // Ajustes da Alice só deste perfil; null = volta a usar os gerais
      if (b.alice !== undefined) config.alice = b.alice ? validarAlice(b.alice) : undefined;
      if (b.config !== undefined || b.alice !== undefined) campos.config = JSON.stringify(config);
      atualizarPerfil(p.id, campos);
      if (b.alice_ativa !== undefined) registrar(p.id, 'alice', b.alice_ativa ? 'Alice ligada no Direct' : 'Alice desligada no Direct');
      emitir('instagram', { perfis: true });
      res.json({ perfil: perfilPublico(obterPerfil(p.id)) });
    }));
    r.post('/perfis/:id/sincronizar', exigirAdmin, rota((req, res) => {
      const p = obterPerfil(id(req));
      atualizarPerfil(p.id, { pausado_ate: null });
      login.buscarAgora(p.id);
      if (tokenDaPagina(p)) tarefa(`${p.id}:coleta`, () => metricas.coletarTudo(p.id, { tudo: true }));
      else tarefa('acessos', ligarEstatisticas);
      res.status(202).json({ ok: true });
    }));
    r.get('/config', exigirAdmin, rota((req, res) => res.json({ config: configPublica() })));
    r.put('/ajustes', exigirAdmin, rota((req, res) => res.json({ config: salvarAjustes(req.body || {}) })));
    r.post('/anuncios/sincronizar', exigirAdmin, rota((req, res) => {
      tarefa('anuncios', () => anuncios.sincronizarAnuncios());
      res.status(202).json({ ok: true });
    }));

    // ---------------------------------------------------------------- comum
    r.get('/estado', algumInstagram, rota((req, res) => {
      const cfg = lerConfig();
      res.json({
        perfis: perfisAtivos().map((p) => ({ ...perfilPublico(p), nao_lidas: direct.naoLidasDoPerfil(p.id) })), comentarios_ativo: cfg.comentarios_ativo,
        relatorio_modelo: cfg.relatorio_modelo, modelos: MODELOS,
        ...contadores(),
      });
    }));
    // Painel "Canais da Alice" (tela IA): cada perfil como um canal, ao lado dos números de WhatsApp
    r.get('/alice', verDirect, rota((req, res) => res.json({
      canais: perfisAtivos().map((p) => ({ ...perfilPublico(p), modo: ajustesDaAlice(p).alice_modo, ...desempenho.aliceNoCanal(p.id) })),
    })));
    r.get('/resumo', algumInstagram, rota((req, res) => res.json(contadores())));
    r.get('/perfis/:id/foto', algumInstagram, rota((req, res) => enviarArquivoLocal(res, arquivoFotoPerfil(id(req)))));

    // ---------------------------------------------------------------- Direct
    r.get('/conversas', verDirect, rota((req, res) => {
      res.json(direct.listarConversas({ perfilId: idValido(req.query.perfil), pasta: String(req.query.pasta || 'todas'), filtro: String(req.query.filtro || 'todas'), busca: String(req.query.q || '') }));
    }));
    r.get('/conversas/:id', verDirect, rota((req, res) => res.json({ conversa: direct.conversaCompleta(id(req)), ia: sdr.estadoParaTela(id(req)) })));
    r.get('/conversas/:id/mensagens', verDirect, rota((req, res) => {
      res.json(direct.mensagensDaConversa(id(req), { antes: req.query.antes ? String(req.query.antes) : null }));
    }));
    r.post('/conversas/:id/historico', verDirect, rota(async (req, res) => res.json(await login.buscarMaisAntigas(id(req)))));
    r.get('/conversas/:id/contato', verDirect, rota((req, res) => res.json(direct.dadosDoContato(id(req)))));
    r.get('/conversas/:id/foto', verDirect, rota((req, res) => enviarArquivoLocal(res, direct.arquivoFotoContato(id(req)))));
    r.patch('/conversas/:id', verDirect, rota((req, res) => res.json({ conversa: direct.definirEstado(id(req), req.body || {}) })));
    r.post('/conversas/:id/mensagens', verDirect, responder, rota(async (req, res) => {
      const texto = String(req.body?.texto || '').trim();
      if (!texto) throw new ErroHttp(400, 'Escreva a mensagem');
      const msgs = await direct.enviar(id(req), { texto: texto.slice(0, 8000) }, { userId: req.user.id, origem: 'crm' });
      res.status(201).json({ mensagens: msgs.map(direct.mensagemParaTela) });
    }));
    r.post('/conversas/:id/arquivo', verDirect, responder, rota(async (req, res) => {
      const arq = await receberArquivo(req);
      try {
        const msgs = await direct.enviar(id(req), { arquivo: arq }, { userId: req.user.id, origem: 'crm' });
        res.status(201).json({ mensagens: msgs.map(direct.mensagemParaTela) });
      } finally {
        fs.rmSync(arq.caminho, { force: true });
      }
    }));
    r.post('/conversas/:id/lead', verDirect, exigirPermissao('leads_editar'), rota((req, res) => {
      const r2 = direct.ligarAoLead(id(req), { telefone: req.body?.telefone || null, nome: req.body?.nome || null, userId: req.user.id });
      res.status(201).json({ lead_id: r2.leadId, novo: r2.novo, conversa: direct.conversaCompleta(id(req)) });
    }));
    r.get('/conversas/:id/ia', verDirect, rota((req, res) => res.json(sdr.estadoParaTela(id(req)))));
    r.post('/conversas/:id/ia', verDirect, responder, rota((req, res) => {
      const status = req.body?.status === 'ativa' ? 'ativa' : 'pausada';
      res.json(sdr.definirEstadoManual(id(req), status));
    }));
    r.post('/sugestoes/:id/aprovar', verDirect, responder, rota(async (req, res) => res.json(await sdr.aprovarSugestao(id(req), { mensagens: req.body?.mensagens, userId: req.user.id }))));
    r.post('/sugestoes/:id/descartar', verDirect, responder, rota((req, res) => res.json({ ok: sdr.descartarSugestao(id(req), req.user.id) })));
    r.get('/midia/:msg/:indice', verDirect, rota((req, res) => {
      const indice = req.params.indice === 'story' ? 'story' : Number(req.params.indice) || 0;
      const arq = direct.arquivoDaMidia(id(req, 'msg'), indice);
      if (!arq) return res.status(404).json({ erro: 'A mídia ainda não foi baixada (ou expirou no Instagram)' });
      return enviarArquivoLocal(res, arq.caminho, arq.mime, { download: req.query.download === '1' });
    }));
    r.post('/midia/:msg/baixar', verDirect, rota(async (req, res) => {
      await direct.baixarMidiasDaMensagem(id(req, 'msg'));
      res.json({ ok: true });
    }));
    r.get('/leads/:id/conversas', verDirect, rota((req, res) => res.json({ conversas: direct.conversasDoLead(id(req)) })));

    // ---------------------------------------------------------------- comentários
    r.get('/comentarios', verComentarios, rota((req, res) => {
      res.json({
        comentarios: comentarios.listarComentarios({ perfilId: idValido(req.query.perfil), postId: req.query.post ? String(req.query.post) : null, filtro: String(req.query.filtro || 'todos'), busca: String(req.query.q || '') }),
        ativo: lerConfig().comentarios_ativo,
      });
    }));
    r.post('/comentarios/lidos', verComentarios, rota((req, res) => { comentarios.marcarLidos(req.body?.ids || []); res.json({ ok: true }); }));
    r.post('/comentarios/:cid/responder', verComentarios, rota(async (req, res) => res.json(await comentarios.responder(req.params.cid, req.body?.texto, req.user.id))));
    r.post('/comentarios/:cid/direct', verComentarios, responder, rota(async (req, res) => res.json(await comentarios.chamarNoDirect(req.params.cid, req.body?.texto, req.user.id))));
    r.post('/comentarios/:cid/ocultar', verComentarios, rota(async (req, res) => { await comentarios.ocultar(req.params.cid, req.body?.oculto !== false); res.json({ ok: true }); }));
    r.post('/comentarios/sincronizar', verComentarios, rota((req, res) => {
      for (const p of perfisAtivos()) tarefa(`${p.id}:comentarios`, () => comentarios.sincronizarComentarios(p.id));
      res.status(202).json({ ok: true });
    }));

    // ---------------------------------------------------------------- desempenho, publicações, anúncios e relatórios
    const periodo = (q) => ({ perfilId: idValido(q.perfil), inicio: q.inicio || null, fim: q.fim || null, dias: Number(q.dias) || 30 });
    r.get('/desempenho', verDesempenho, rota((req, res) => res.json(desempenho.painel(periodo(req.query)))));
    r.get('/posts', verDesempenho, rota((req, res) => {
      const q = req.query;
      res.json({ posts: desempenho.listarPosts({ ...periodo(q), dias: q.dias ? Number(q.dias) : null, formato: q.formato || null, ordenar: q.ordenar || 'recentes', busca: String(q.q || ''), limite: Number(q.limite) || 200 }) });
    }));
    r.get('/posts/:pid', verDesempenho, rota((req, res) => {
      const d = desempenho.detalhePost(req.params.pid);
      if (!d) throw new ErroHttp(404, 'Publicação não encontrada');
      res.json({ post: d });
    }));
    r.get('/posts/:pid/miniatura', algumInstagram, rota(async (req, res) => enviarArquivoLocal(res, await metricas.arquivoMiniatura(req.params.pid))));
    r.get('/anuncios', verDesempenho, rota((req, res) => res.json({ anuncios: desempenho.listarAnuncios(periodo(req.query)) })));
    r.get('/relatorios', verDesempenho, rota((req, res) => res.json({ relatorios: relatorios.listarRelatorios(), gasto_hoje: relatorios.gastoHoje(), teto: lerConfig().teto_relatorios_dia })));
    r.get('/relatorios/:id', verDesempenho, rota((req, res) => res.json({ relatorio: relatorios.obterRelatorio(id(req)) })));
    r.post('/relatorios', verDesempenho, rota((req, res) => {
      const b = req.body || {};
      // Relatório de "todos os perfis" só para quem vê todos; senão, escolha o perfil
      if (!idValido(b.perfil_id) && get('SELECT 1 AS ok FROM ig_perfis WHERE ativo = 1 AND NOT perfil_ok(id) LIMIT 1')) {
        throw new ErroHttp(400, 'Escolha o perfil do relatório');
      }
      const novo = relatorios.pedirRelatorio({ perfilId: idValido(b.perfil_id), de: b.de || null, ate: b.ate || null, tipo: b.de || b.ate ? 'periodo' : 'manual', userId: req.user.id, modelo: b.modelo || null });
      res.status(202).json({ id: novo });
    }));

    app.use('/api/instagram', r);
  },

  start() {
    login.iniciarRelogio();
    relatorios.soltarPresos();
    sdr.iniciarRelogioSdr();
    relogio = setInterval(() => { ciclo().catch((err) => console.error('[instagram] ciclo:', err.message)); }, 30000);
    relogio.unref?.();
    // Primeiro ciclo logo depois de ligar (sem atrasar a subida do CRM)
    setTimeout(() => ciclo().catch(() => {}), 15000).unref?.();
  },

  stop() {
    login.pararRelogio();
    navegador.parar().catch(() => {});
    sdr.pararRelogioSdr();
    if (relogio) clearInterval(relogio);
    relogio = null;
  },
};
