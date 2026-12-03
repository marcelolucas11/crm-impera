// Logs do sistema (Equipe e integrações → Logs): lista os erros, avisos, quedas e reinícios com nome em português,
// a saúde do CRM agora, os problemas mais frequentes e o Guia de erros. A gravação fica em src/logs.js.
// Ver os logs exige a permissão "logs" (administrador sempre vê); apagar, só administrador.
// Qualquer pessoa logada pode mandar os erros que a tela dela viu (sem conexão, 502 do proxy, travamento da tela).
import { Router } from 'express';
import { all, get, run } from '../../db.js';
import { exigirLogin, exigirAdmin, exigirPermissao } from '../auth/middleware.js';
import { ORIGENS, CATALOGO, entradaDoCodigo, nomeDoErro, guiaDeErros, classificar } from '../../catalogoErros.js';
import {
  registrarLog, iniciarMonitor, pararMonitor, saudeDoCrm, gravarPendentes, esquecerAbertos, DIAS_GUARDADOS, semSegredos,
} from '../../logs.js';
import { instancias } from '../whatsapp/instancias.js';
import { lerJson } from '../../events.js';

const PERIODOS = { '1h': 3600000, '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000 };
const NIVEIS = ['erro', 'aviso', 'queda', 'info'];
const LINHA_DO_TEMPO = ['CRM_LIGOU', 'CRM_DESLIGADO', 'CRM_ATUALIZADO'];
const desde = (ms) => new Date(Date.now() - ms).toISOString();

// Linha do banco → o que a tela mostra (nome, explicação e o que fazer saem do catálogo, pelo código)
function paraTela(l) {
  const e = entradaDoCodigo(l.codigo);
  return {
    id: l.id,
    criado_em: l.criado_em,
    ultimo_em: l.ultimo_em,
    nivel: l.nivel,
    origem: l.origem,
    origem_nome: ORIGENS[l.origem] || l.origem,
    codigo: l.codigo,
    nome: nomeDoErro(e, l.origem),
    catalogado: !e.generico,
    significa: e.significa,
    fazer: e.fazer,
    mensagem: l.mensagem,
    detalhe: l.detalhe,
    contexto: lerJson(l.contexto, null),
    usuario: l.usuario || null,
    repeticoes: l.repeticoes,
  };
}

// Filtros da lista (período, tipo, origem e busca — a busca também acha pelo nome em português)
function montarFiltro(q) {
  const onde = [];
  const params = [];
  const periodo = PERIODOS[q.periodo];
  if (periodo) { onde.push('l.ultimo_em >= ?'); params.push(desde(periodo)); }
  const tipo = String(q.tipo || 'problemas');
  if (tipo === 'problemas') onde.push("l.nivel IN ('erro', 'aviso', 'queda')");
  else if (tipo === 'queda') {
    onde.push(`(l.nivel = 'queda' OR l.codigo IN (${LINHA_DO_TEMPO.map(() => '?').join(', ')}))`);
    params.push(...LINHA_DO_TEMPO);
  } else if (NIVEIS.includes(tipo)) { onde.push('l.nivel = ?'); params.push(tipo); }
  if (q.origem && ORIGENS[q.origem]) { onde.push('l.origem = ?'); params.push(q.origem); }
  if (q.codigo) { onde.push('l.codigo = ?'); params.push(String(q.codigo).slice(0, 60)); }
  const busca = String(q.busca || '').trim().slice(0, 100);
  if (busca) {
    const termo = busca.toLowerCase();
    const codigos = CATALOGO.filter((e) => `${e.nome} ${e.codigo}`.toLowerCase().includes(termo)).map((e) => e.codigo);
    const like = `%${busca.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const partes = ["l.mensagem LIKE ? ESCAPE '\\'", "l.detalhe LIKE ? ESCAPE '\\'", "l.contexto LIKE ? ESCAPE '\\'"];
    params.push(like, like, like);
    if (codigos.length) {
      partes.push(`l.codigo IN (${codigos.map(() => '?').join(', ')})`);
      params.push(...codigos);
    }
    onde.push(`(${partes.join(' OR ')})`);
  }
  return { onde, params };
}

function contagens() {
  const soma = (sql, params) => get(sql, params)?.n || 0;
  const d24 = desde(PERIODOS['24h']);
  const d7 = desde(PERIODOS['7d']);
  return {
    erros_24h: soma("SELECT COALESCE(SUM(repeticoes), 0) AS n FROM logs_sistema WHERE nivel = 'erro' AND ultimo_em >= ?", [d24]),
    avisos_24h: soma("SELECT COALESCE(SUM(repeticoes), 0) AS n FROM logs_sistema WHERE nivel = 'aviso' AND ultimo_em >= ?", [d24]),
    quedas_7d: soma("SELECT COUNT(*) AS n FROM logs_sistema WHERE nivel = 'queda' AND criado_em >= ?", [d7]),
    reinicios_7d: soma("SELECT COUNT(*) AS n FROM logs_sistema WHERE codigo = 'CRM_LIGOU' AND criado_em >= ?", [d7]),
  };
}

// Problemas que mais se repetiram nos últimos 7 dias (soma das repetições por código e origem)
function frequentes() {
  return all(
    `SELECT codigo, origem, SUM(repeticoes) AS ocorrencias, MAX(ultimo_em) AS ultimo_em, COUNT(*) AS linhas
       FROM logs_sistema WHERE nivel IN ('erro', 'aviso', 'queda') AND ultimo_em >= ?
      GROUP BY codigo, origem ORDER BY ocorrencias DESC, ultimo_em DESC LIMIT 6`,
    [desde(PERIODOS['7d'])]
  ).map((r) => {
    const e = entradaDoCodigo(r.codigo);
    return { ...r, nome: nomeDoErro(e, r.origem), origem_nome: ORIGENS[r.origem] || r.origem, fazer: e.fazer, nivel: e.generico ? 'erro' : e.nivel };
  });
}

function whatsappAgora() {
  return [...instancias.values()].map((e) => ({ id: e.id, status: e.status, erro: e.erro || null }));
}

// Limite simples para a rota da tela: no máximo 120 erros por minuto por pessoa
const enviosNavegador = new Map();
function dentroDoLimite(userId, n) {
  const agora = Date.now();
  const atual = enviosNavegador.get(userId);
  if (!atual || agora - atual.inicio > 60000) { enviosNavegador.set(userId, { inicio: agora, n }); return true; }
  atual.n += n;
  return atual.n <= 120;
}

const texto = (v, max) => (v === undefined || v === null ? null : String(v).slice(0, max));

export default {
  name: 'logs',
  register(app) {
    const r = Router();
    r.use(exigirLogin);

    // Erros vistos pela tela do navegador (mandados em lote quando o CRM volta a responder)
    r.post('/navegador', (req, res) => {
      const lista = (Array.isArray(req.body?.erros) ? req.body.erros : []).slice(0, 20);
      if (!dentroDoLimite(req.user.id, lista.length)) return res.json({ ok: true, ignorados: lista.length });
      const navegador = texto(req.get('user-agent'), 200);
      let guardados = 0;
      for (const e of lista) {
        const status = Number(e?.status) || null;
        const mensagem = texto(e?.mensagem, 1000) || (status ? `Resposta ${status} sem explicação do CRM` : 'Erro na tela');
        const entrada = classificar({ mensagem, status, origem: 'navegador' });
        if (entrada.registrar === false) continue;
        registrarLog({
          origem: 'navegador', codigo: entrada.codigo, mensagem, status,
          nivel: entrada.generico ? 'aviso' : entrada.nivel,
          detalhe: texto(e?.detalhe, 4000),
          contexto: {
            rota: e?.rota ? `${texto(e?.metodo, 8) || 'GET'} ${texto(e.rota, 200)}` : null,
            status, pagina: texto(e?.pagina, 60), visto_em: texto(e?.quando, 40), vezes: Number(e?.vezes) || 1, navegador,
          },
          userId: req.user.id,
        });
        guardados++;
      }
      res.json({ ok: true, guardados });
    });

    const podeVer = exigirPermissao('logs');

    r.get('/', podeVer, (req, res) => {
      gravarPendentes(); // o que acabou de acontecer já aparece
      const limite = Math.min(300, Math.max(10, Number(req.query.limite) || 100));
      const { onde, params } = montarFiltro(req.query);
      // Paginação pelo cursor "ultimo_em|id" do último item da página anterior
      const [antesEm, antesId] = String(req.query.antes || '').split('|');
      if (antesEm && Number(antesId)) {
        onde.push('(l.ultimo_em < ? OR (l.ultimo_em = ? AND l.id < ?))');
        params.push(antesEm, antesEm, Number(antesId));
      }
      const linhas = all(
        `SELECT l.*, u.name AS usuario FROM logs_sistema l LEFT JOIN users u ON u.id = l.user_id
          ${onde.length ? `WHERE ${onde.join(' AND ')}` : ''}
          ORDER BY l.ultimo_em DESC, l.id DESC LIMIT ?`,
        [...params, limite + 1]
      );
      const mais = linhas.length > limite;
      res.json({ logs: linhas.slice(0, limite).map(paraTela), mais, dias_guardados: DIAS_GUARDADOS });
    });

    r.get('/resumo', podeVer, (req, res) => {
      gravarPendentes();
      const desdeId = Number(req.query.desde) || 0;
      const ultimo = get(
        "SELECT id, codigo, origem, ultimo_em FROM logs_sistema WHERE nivel IN ('erro', 'queda') ORDER BY ultimo_em DESC, id DESC LIMIT 1"
      );
      res.json({
        saude: { ...saudeDoCrm(), whatsapp: whatsappAgora() },
        contagem: contagens(),
        frequentes: frequentes(),
        ultimo_problema: ultimo ? { id: ultimo.id, nome: nomeDoErro(entradaDoCodigo(ultimo.codigo), ultimo.origem), ultimo_em: ultimo.ultimo_em } : null,
        ultimo_id: get('SELECT MAX(id) AS n FROM logs_sistema')?.n || 0,
        novos: desdeId
          ? get("SELECT COUNT(*) AS n FROM logs_sistema WHERE id > ? AND nivel IN ('erro', 'queda')", [desdeId])?.n || 0
          : 0,
      });
    });

    // Só o número de problemas novos (bolinha na aba Logs, sem montar o resumo inteiro)
    r.get('/novos', podeVer, (req, res) => {
      gravarPendentes();
      const desdeId = Number(req.query.desde) || 0;
      const ultimoId = get('SELECT MAX(id) AS n FROM logs_sistema')?.n || 0;
      const novos = desdeId ? get("SELECT COUNT(*) AS n FROM logs_sistema WHERE id > ? AND nivel IN ('erro', 'queda')", [desdeId])?.n || 0 : 0;
      res.json({ novos, ultimo_id: ultimoId });
    });

    r.get('/catalogo', podeVer, (_req, res) => {
      res.json({ grupos: guiaDeErros(), origens: ORIGENS });
    });

    r.delete('/', exigirAdmin, (req, res) => {
      gravarPendentes();
      const r2 = run('DELETE FROM logs_sistema');
      esquecerAbertos();
      registrarLog({
        nivel: 'info', origem: 'servidor', codigo: 'LOGS_APAGADOS',
        mensagem: semSegredos(`${req.user.name} apagou ${r2.changes} registro(s).`), userId: req.user.id,
      });
      gravarPendentes();
      res.json({ ok: true, apagados: r2.changes });
    });

    app.use('/api/logs', r);
  },
  start() {
    iniciarMonitor();
  },
  stop() {
    pararMonitor();
    gravarPendentes();
  },
};
