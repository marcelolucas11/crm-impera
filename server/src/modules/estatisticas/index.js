// Módulo de estatísticas: entrada de leads, respostas, tempo de resposta, follow-up, funil, UTMs e equipe
import { responderJson } from '../../cache.js';
import { get, all } from '../../db.js';
import { config } from '../../config.js';
import { exigirLogin, exigirPermissao } from '../auth/middleware.js';
import { ambientesDoUsuario, ehAdm } from '../auth/permissoes.js';
import { noAmbiente, emVariosAmbientes, nomeDoAmbiente, ambienteAtual } from '../../ambiente.js';
import { rotuloFormulario } from '../yayforms/catalogo.js';

const DIA_MS = 86400000;
const MAX_DIAS = 400;

function mediana(valores) {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

const pct = (parte, total) => (total ? Math.round((parte / total) * 1000) / 10 : null);

function lerJsonSeguro(texto) {
  if (!texto) return {};
  try { return JSON.parse(texto) || {}; } catch { return {}; }
}

// Janela [inicioMs, fimMs). Sem início/fim explícitos, vale "últimos N dias" a partir de agora.
function janela({ dias, inicio, fim }) {
  const agoraMs = Date.now();
  const i = Date.parse(inicio);
  const f = Date.parse(fim);
  if (Number.isFinite(i) && Number.isFinite(f) && f > i) {
    const fimMs = Math.min(f, agoraMs + DIA_MS);
    const inicioMs = Math.max(i, fimMs - MAX_DIAS * DIA_MS);
    return { inicioMs, fimMs };
  }
  const d = Math.max(1, Math.min(MAX_DIAS, Number(dias) || 30));
  // fim um pouco à frente: o lead criado neste mesmo milissegundo ainda entra
  return { inicioMs: agoraMs - d * DIA_MS, fimMs: agoraMs + 1000 };
}

// Quando a pessoa entrou (não quando o cartão foi criado): um lote importado não conta como leads novos do dia.
const entrada = (t = '') => `COALESCE(${t}entrada_em, ${t}created_at)`;
// Lead que já tinha entrado há mais de um dia quando chegou ao CRM: a equipe não tinha como responder antes disso
const naoImportado = (t = '') => `julianday(${t}created_at) - julianday(${entrada(t)}) <= 1`;
// Data em que a pessoa marcou a reunião (created_at = quando a reunião foi importada para o CRM)
const AGENDADA_EM = 'COALESCE(booked_at, created_at)';

export function calcularEstatisticas({ dias = 30, inicio, fim, fusoMin = 0 } = {}) {
  const { inicioMs, fimMs } = janela({ dias, inicio, fim });
  const duracaoMs = fimMs - inicioMs;
  const desde = new Date(inicioMs).toISOString();
  const ate = new Date(fimMs).toISOString();
  const anterior = new Date(inicioMs - duracaoMs).toISOString();
  const fuso = `${fusoMin >= 0 ? '+' : ''}${Math.trunc(fusoMin)} minutes`;
  const horas = config.followupHours;
  const atrasoSql = `(julianday('now') - julianday(COALESCE(l.last_contact_at, l.created_at))) * 24 > ?`;
  // Ambientes: tudo filtrado pelo ambiente (ou pelos ambientes da visão "Todos") — leads e reuniões têm ambiente_id
  const noPeriodo = `${entrada()} >= ? AND ${entrada()} < ? AND amb_ok(ambiente_id)`;
  const p = [desde, ate];

  // --- Entrada e resposta ---
  const novos = get(`SELECT count(*) n FROM leads WHERE ${noPeriodo}`, p).n;
  const novosAntes = get(`SELECT count(*) n FROM leads WHERE ${noPeriodo}`, [anterior, desde]).n;
  const respondidos = get(`SELECT count(*) n FROM leads WHERE ${noPeriodo} AND first_contact_at IS NOT NULL`, p).n;
  const respondidosAntes = get(
    `SELECT count(*) n FROM leads WHERE ${noPeriodo} AND first_contact_at IS NOT NULL`,
    [anterior, desde]
  ).n;
  const tempos = all(
    `SELECT max(0, (julianday(first_contact_at) - julianday(created_at)) * 1440) AS minutos
       FROM leads WHERE ${noPeriodo} AND first_contact_at IS NOT NULL AND ${naoImportado()}`,
    p
  ).map((r) => r.minutos);
  const novosNaHora = get(`SELECT count(*) n FROM leads WHERE ${noPeriodo} AND ${naoImportado()}`, p).n;
  const em1h = tempos.filter((m) => m <= 60).length;

  // --- Situação agora ---
  const doAmb = 'amb_ok(l.ambiente_id)';
  const abertos = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND ${doAmb}`).n;
  const atrasados = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND ${atrasoSql} AND ${doAmb}`, [horas]).n;
  const aguardando = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND l.waiting_since IS NOT NULL AND ${doAmb}`).n;
  const nuncaContatados = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND l.first_contact_at IS NULL AND ${doAmb}`).n;

  // --- Resultados no período ---
  const resultado = (kind) =>
    get(
      'SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = ? AND l.stage_changed_at >= ? AND l.stage_changed_at < ? AND amb_ok(l.ambiente_id)',
      [kind, desde, ate]
    ).n;
  const ganhos = resultado('won');
  const perdidos = resultado('lost');
  const reunioes = get(`SELECT count(*) n, sum(status = 'canceled') canceladas FROM calendly_events WHERE ${AGENDADA_EM} >= ? AND ${AGENDADA_EM} < ? AND amb_ok(ambiente_id)`, p);
  const mensagens = get(
    'SELECT sum(from_me = 0) recebidas, sum(from_me = 1) enviadas FROM wa_messages WHERE timestamp >= ? AND timestamp < ? AND num_dono(instance_id)',
    p
  );

  // --- Funil do formulário: iniciaram → completaram → agendaram (Calendly) ---
  // Só leads que vieram do Yay! Forms e entraram no período. "Agendou" = tem ao menos uma reunião ativa (passada ou futura).
  const funilForms = get(
    `SELECT count(*) AS iniciaram,
            sum(completo) AS completaram,
            sum(agendou) AS agendaram,
            sum(completo AND agendou) AS completaram_e_agendaram,
            sum(completo AND NOT agendou) AS completaram_sem_agendar,
            sum(NOT completo AND agendou) AS parciais_que_agendaram
       FROM (
         SELECT COALESCE(json_extract(l.extra, '$.parcial'), 0) = 0 AS completo,
                EXISTS (SELECT 1 FROM calendly_events c WHERE c.lead_id = l.id AND c.status = 'active') AS agendou
           FROM leads l WHERE l.source = 'yayforms' AND ${entrada('l.')} >= ? AND ${entrada('l.')} < ? AND amb_ok(l.ambiente_id)
       )`,
    p
  );
  const nf = (v) => v || 0;

  // --- Por dia (no fuso de quem está vendo), do primeiro ao último dia da janela ---
  const diaLocal = (ms) => new Date(ms + fusoMin * 60000).toISOString().slice(0, 10);
  const porDiaBanco = new Map(
    all(
      `SELECT date(${entrada()}, ?) AS dia, count(*) AS entradas, sum(first_contact_at IS NOT NULL) AS respondidos
         FROM leads WHERE ${noPeriodo} GROUP BY dia`,
      [fuso, ...p]
    ).map((r) => [r.dia, r])
  );
  const porDia = [];
  const ultimoDia = diaLocal(fimMs - 1);
  for (let dia = diaLocal(inicioMs), guarda = 0; dia <= ultimoDia && guarda <= MAX_DIAS + 1; guarda++) {
    const r = porDiaBanco.get(dia);
    porDia.push({ dia, entradas: r?.entradas || 0, respondidos: r?.respondidos || 0 });
    dia = new Date(Date.parse(`${dia}T00:00:00Z`) + DIA_MS).toISOString().slice(0, 10);
  }

  // --- Por origem (Calendly não é origem: é onde o lead do formulário marca a reunião), formulário, etapa e responsável ---
  const porOrigem = all(
    `SELECT source AS origem, count(*) AS total FROM leads WHERE ${noPeriodo} AND source <> 'calendly' GROUP BY source ORDER BY total DESC`,
    p
  );
  // Agrupa pelo ID do formulário (o nome pode ter mudado) e mostra sempre o nome, nunca o código
  const porFormulario = all(
    `SELECT json_extract(extra, '$.form_id') AS form_id, max(json_extract(extra, '$.formulario')) AS nome,
            count(*) AS total, sum(first_contact_at IS NOT NULL) AS respondidos
       FROM leads
      WHERE ${noPeriodo} AND source <> 'calendly'
        AND COALESCE(json_extract(extra, '$.form_id'), json_extract(extra, '$.formulario')) IS NOT NULL
      GROUP BY COALESCE(json_extract(extra, '$.form_id'), json_extract(extra, '$.formulario')) ORDER BY total DESC LIMIT 8`,
    p
  ).map(({ form_id, nome, ...r }) => ({ formulario: rotuloFormulario(form_id, nome), form_id, ...r }));
  // Na visão "Todos" as colunas de mesmo nome e tipo dos vários ambientes viram uma só
  const etapasBrutas = all(
    `SELECT s.id, s.name AS nome, s.color AS cor, s.kind AS tipo, s.role AS papel, s.position AS posicao, count(l.id) AS total
       FROM stages s LEFT JOIN leads l ON l.stage_id = s.id
      WHERE amb_ok(s.ambiente_id)
      GROUP BY s.id ORDER BY s.position, s.id`
  );
  const representante = new Map();
  const porNomeTipo = new Map();
  const porEtapa = [];
  for (const e of etapasBrutas) {
    const k = `${String(e.nome).trim().toLowerCase()}|${e.tipo}`;
    const ja = porNomeTipo.get(k);
    if (ja) { ja.total += e.total; representante.set(e.id, ja.id); continue; }
    const item = { ...e };
    porNomeTipo.set(k, item);
    representante.set(e.id, e.id);
    porEtapa.push(item);
  }
  const porResponsavel = all(
    `SELECT COALESCE(u.name, 'Sem responsável') AS nome,
            sum(s.kind = 'open') AS abertos,
            sum(s.kind = 'open' AND ${atrasoSql}) AS atrasados,
            sum(s.kind = 'open' AND l.waiting_since IS NOT NULL) AS aguardando,
            sum(${entrada('l.')} >= ? AND ${entrada('l.')} < ? AND l.first_contact_at IS NOT NULL) AS respondidos_periodo,
            sum(s.kind = 'won' AND l.stage_changed_at >= ? AND l.stage_changed_at < ?) AS ganhos_periodo
       FROM leads l JOIN stages s ON s.id = l.stage_id LEFT JOIN users u ON u.id = l.owner_id
      WHERE amb_ok(l.ambiente_id)
      GROUP BY l.owner_id ORDER BY abertos DESC`,
    [horas, desde, ate, desde, ate]
  );

  // --- Leads do período, um a um: base do funil, das UTMs, da entrada por hora e do mapa dia × hora ---
  // Etapas pelas quais o lead já passou vêm do histórico (stage_changed guarda o nome da etapa de destino).
  const idPorNome = new Map(porEtapa.map((s) => [String(s.nome).trim().toLowerCase(), s.id]));
  const passou = new Map();
  for (const h of all(
    `SELECT e.lead_id, json_extract(e.data, '$.para') AS para
       FROM lead_events e JOIN leads l ON l.id = e.lead_id
      WHERE e.type = 'stage_changed' AND ${entrada('l.')} >= ? AND ${entrada('l.')} < ? AND amb_ok(l.ambiente_id)`,
    p
  )) {
    const id = idPorNome.get(String(h.para || '').trim().toLowerCase());
    if (!id) continue;
    if (!passou.has(h.lead_id)) passou.set(h.lead_id, new Set());
    passou.get(h.lead_id).add(id);
  }
  const chavesUtm = new Set();
  const leadsPeriodo = all(
    `SELECT id, name, ${entrada()} AS entrou, stage_id, source, first_contact_at IS NOT NULL AS respondido,
            json_extract(extra, '$.utm') AS utm
       FROM leads WHERE ${noPeriodo} ORDER BY entrou`,
    p
  ).map((l) => {
    const utm = {};
    for (const [k, v] of Object.entries(lerJsonSeguro(l.utm))) {
      if (v === null || v === undefined || v === '' || typeof v === 'object') continue;
      const chave = String(k).toLowerCase();
      utm[chave] = String(v).slice(0, 200);
      chavesUtm.add(chave);
    }
    return {
      id: l.id,
      n: l.name || null,
      c: l.entrou,
      s: representante.get(l.stage_id) ?? l.stage_id,
      p: [...(passou.get(l.id) || [])],
      r: l.respondido ? 1 : 0,
      o: l.source,
      u: utm,
    };
  });

  return {
    periodo: { dias: Math.round(duracaoMs / DIA_MS), desde, ate },
    followup_horas: horas,
    entrada: {
      novos,
      anteriores: novosAntes,
      variacao: novosAntes ? Math.round(((novos - novosAntes) / novosAntes) * 1000) / 10 : null,
      respondidos,
      taxa_resposta: pct(respondidos, novos),
      taxa_resposta_anterior: pct(respondidosAntes, novosAntes),
      tempo_resposta_mediana_min: tempos.length ? Math.round(mediana(tempos)) : null,
      tempo_resposta_media_min: tempos.length ? Math.round(tempos.reduce((a, b) => a + b, 0) / tempos.length) : null,
      respondidos_em_1h: em1h,
      taxa_resposta_1h: pct(em1h, novosNaHora),
    },
    agora: {
      abertos,
      atrasados,
      em_dia: abertos - atrasados,
      taxa_followup_em_dia: pct(abertos - atrasados, abertos),
      aguardando,
      nunca_contatados: nuncaContatados,
    },
    resultados: {
      ganhos,
      perdidos,
      taxa_conversao: pct(ganhos, novos),
      reunioes_agendadas: reunioes.n || 0,
      reunioes_canceladas: reunioes.canceladas || 0,
      mensagens_recebidas: mensagens.recebidas || 0,
      mensagens_enviadas: mensagens.enviadas || 0,
    },
    funil_forms: {
      iniciaram: nf(funilForms.iniciaram),
      completaram: nf(funilForms.completaram),
      agendaram: nf(funilForms.agendaram),
      completaram_e_agendaram: nf(funilForms.completaram_e_agendaram),
      completaram_sem_agendar: nf(funilForms.completaram_sem_agendar),
      parciais_que_agendaram: nf(funilForms.parciais_que_agendaram),
      taxa_conclusao: pct(nf(funilForms.completaram), nf(funilForms.iniciaram)),
      taxa_agendamento: pct(nf(funilForms.completaram_e_agendaram), nf(funilForms.completaram)),
    },
    por_dia: porDia,
    por_origem: porOrigem,
    por_formulario: porFormulario,
    por_etapa: porEtapa,
    por_responsavel: porResponsavel,
    leads: leadsPeriodo,
    chaves_utm: [...chavesUtm].sort(),
  };
}

// Ranking por pessoa (um ambiente = uma pessoa): leads recebidos, respondidos, tempo da 1ª resposta, follow-up em dia,
// reuniões, no-show, propostas, fechados e uso da IA. Só os ambientes que quem pede pode ver.
export function rankingPorAmbiente(ids, { dias = 30, inicio, fim } = {}) {
  const { inicioMs, fimMs } = janela({ dias, inicio, fim });
  const desde = new Date(inicioMs).toISOString();
  const ate = new Date(fimMs).toISOString();
  const horas = config.followupHours;
  return ids.map((id) => noAmbiente(id, () => {
    const p = [desde, ate];
    const base = `FROM leads l WHERE ${entrada('l.')} >= ? AND ${entrada('l.')} < ? AND amb_ok(l.ambiente_id)`;
    const recebidos = get(`SELECT count(*) n ${base}`, p).n;
    const respondidos = get(`SELECT count(*) n ${base} AND l.first_contact_at IS NOT NULL`, p).n;
    const tempos = all(`SELECT max(0, (julianday(l.first_contact_at) - julianday(l.created_at)) * 1440) AS m ${base} AND l.first_contact_at IS NOT NULL AND ${naoImportado('l.')}`, p).map((r) => r.m);
    const abertos = get("SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND amb_ok(l.ambiente_id)").n;
    const atrasados = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND amb_ok(l.ambiente_id)
      AND (julianday('now') - julianday(COALESCE(l.last_contact_at, l.created_at))) * 24 > ?`, [horas]).n;
    // Agendadas: pela data em que a pessoa marcou. Realizadas e no-show: pela data da reunião, só as que já passaram
    const agendadas = get(`SELECT count(*) n FROM calendly_events WHERE status = 'active' AND ${AGENDADA_EM} >= ? AND ${AGENDADA_EM} < ? AND amb_ok(ambiente_id)`, p).n;
    const passadas = get(`SELECT sum(COALESCE(no_show, 0) = 0) AS realizadas, sum(COALESCE(no_show, 0) = 1) AS no_show FROM calendly_events
      WHERE status = 'active' AND julianday(start_time) >= julianday(?) AND julianday(start_time) < min(julianday(?), julianday('now')) AND amb_ok(ambiente_id)`, p);
    const propostas = get(`SELECT count(DISTINCT e.lead_id) n FROM lead_events e JOIN leads l ON l.id = e.lead_id
      WHERE e.type = 'stage_changed' AND e.created_at >= ? AND e.created_at < ? AND amb_ok(l.ambiente_id)
        AND lower(json_extract(e.data, '$.para')) IN (SELECT lower(name) FROM stages WHERE role = 'proposta' AND amb_ok(ambiente_id))`, p).n;
    const fechados = get(`SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'won' AND l.stage_changed_at >= ? AND l.stage_changed_at < ? AND amb_ok(l.ambiente_id)`, p).n;
    const ia = get(`SELECT COALESCE(sum(tokens_entrada), 0) AS entrada, COALESCE(sum(tokens_saida), 0) AS saida FROM ia_registro
      WHERE created_at >= ? AND created_at < ? AND amb_ok(ambiente_id)`, p);
    const organizador = get('SELECT COALESCE(sum(custo_usd), 0) AS usd FROM organizador_uso WHERE created_at >= ? AND created_at < ? AND amb_ok(ambiente_id)', p).usd;
    return {
      ambiente_id: id,
      nome: nomeDoAmbiente(id),
      leads_recebidos: recebidos,
      respondidos,
      taxa_resposta: pct(respondidos, recebidos),
      tempo_primeira_resposta_mediana_min: tempos.length ? Math.round(mediana(tempos)) : null,
      taxa_followup_em_dia: pct(abertos - atrasados, abertos),
      reunioes_agendadas: agendadas,
      reunioes_realizadas: passadas.realizadas || 0,
      no_show: passadas.no_show || 0,
      propostas,
      fechados,
      tokens_ia: (ia.entrada || 0) + (ia.saida || 0),
      custo_organizador_usd: Math.round((organizador || 0) * 100) / 100,
    };
  })).sort((a, b) => b.fechados - a.fechados || b.leads_recebidos - a.leads_recebidos);
}

// Ambientes que a pessoa pode ver nas estatísticas (precisa da permissão "estatisticas" em cada um)
function ambientesComEstatisticas(user) {
  return ambientesDoUsuario(user).filter((a) => a.permissoes.estatisticas).map((a) => a.id);
}

export default {
  name: 'estatisticas',
  register(app) {
    // ?visao=todos (ADM/gerente: soma dos ambientes que pode ver, com ranking por pessoa) ou ?visao=<id do ambiente>
    app.get('/api/estatisticas', exigirLogin, exigirPermissao('estatisticas'), (req, res) => {
      const fusoMin = Math.max(-840, Math.min(840, Number(req.query.fuso) || 0));
      const filtro = { dias: req.query.dias, inicio: req.query.inicio, fim: req.query.fim, fusoMin };
      const visao = String(req.query.visao || '');
      const permitidos = ambientesComEstatisticas(req.user);
      const podeTodos = ehAdm(req.user) || req.user.cargo === 'gerente';
      let rodar = (fn) => fn();
      let ranking = null;
      if (visao === 'todos' && podeTodos && permitidos.length) {
        rodar = (fn) => emVariosAmbientes(permitidos, fn);
        ranking = () => rankingPorAmbiente(permitidos, filtro);
      } else if (/^\d+$/.test(visao) && Number(visao) !== req.ambiente?.id) {
        if (!permitidos.includes(Number(visao))) return res.status(403).json({ erro: 'Você não pode ver as estatísticas desse ambiente' });
        rodar = (fn) => noAmbiente(Number(visao), fn);
      }
      // A tela atualiza sozinha a cada minuto: o mesmo período é reaproveitado até algo mudar nos dados
      rodar(() => responderJson(req, res, {
        chave: `estatisticas|${JSON.stringify(filtro)}|${visao === 'todos' && ranking ? 'todos' : ''}`,
        tabelas: ['leads', 'lead_events', 'stages', 'users', 'wa_messages', 'calendly_events', 'ia_registro', 'organizador_uso'],
        ttlMs: 60000,
      }, () => ({
        ...calcularEstatisticas(filtro),
        visao: ranking ? 'todos' : String(ambienteAtual() || ''),
        ranking: ranking ? ranking() : null,
        ambientes_disponiveis: podeTodos ? permitidos.map((id) => ({ id, nome: nomeDoAmbiente(id) })) : [],
      })));
    });
  },
};
