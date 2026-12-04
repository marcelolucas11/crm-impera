// Módulo Organizador do kanban por IA: lê as conversas dos leads e avança cada um pelas etapas sozinho.
// Telas: "IA → Organizador do kanban". Tirar este módulo da lista não quebra nada (o kanban continua manual).
import { Router } from 'express';
import { get, all } from '../../db.js';
import { exigirLogin, exigirConfigAmbiente as exigirAdmin, exigirPermissao } from '../auth/middleware.js';
import { idValido, ErroHttp, criarRota } from '../../util.js';
import { ErroIA } from '../ia/cliente.js';
import { meiaNoiteNoFuso } from '../ia/protecao.js';
import { lerConfig, salvarConfig, custoDaChamada, fusoDoDia, MODELOS } from './config.js';
import { etapasAbertas, PAPEIS, desfazerMovimento } from './etapas.js';
import {
  varrer, gastoHoje, maxMsgId, maxEventoId, iniciarOrganizacao, aplicarOrganizacao, cancelarOrganizacao, estadoTarefa, leadsDoPeriodo,
  iniciarRelogio, pararRelogio,
} from './motor.js';
import { emitir } from '../../tempoReal.js';
import { temDadosParaLer } from './avaliacao.js';
import { iniciarGeracao, estadoTarefa as estadoGeracao, dispensarGeracao, estimar as estimarGeracao, ORIENTACAO_QUALIFICADO_PADRAO } from './gerador.js';
import { MODELO_PLAYBOOK_PADRAO } from '../ia/config.js';

const rota = criarRota('organizador', [ErroIA]);

function movimentos(limite = 40) {
  return all(
    `SELECT m.id, m.lead_id, l.name AS lead_nome, m.de_nome, m.para_nome, m.origem, m.modo, m.motivo, m.trecho,
            m.desfeito_em, u.name AS desfeito_por_nome, m.created_at
       FROM organizador_movimentos m LEFT JOIN leads l ON l.id = m.lead_id LEFT JOIN users u ON u.id = m.desfeito_por
      WHERE amb_ok(l.ambiente_id)
      ORDER BY m.id DESC LIMIT ?`, [limite]
  );
}

function estado() {
  const cfg = lerConfig();
  const etapas = etapasAbertas();
  const gasto = gastoHoje();
  const pendentes = get("SELECT count(*) AS n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.ia_pendente_desde IS NOT NULL AND s.kind = 'open' AND amb_ok(l.ambiente_id)").n;
  const hoje = new Date(meiaNoiteNoFuso(Date.now(), fusoDoDia())).toISOString();
  const movidosHoje = get('SELECT count(*) AS n FROM organizador_movimentos m JOIN leads l ON l.id = m.lead_id WHERE m.created_at >= ? AND m.desfeito_em IS NULL AND amb_ok(l.ambiente_id)', [hoje]).n;
  const { inicio_msg_id, cursor_msg_id, ...publica } = cfg;
  return {
    config: publica,
    modelos: MODELOS,
    etapas: etapas.map((s) => ({ id: s.id, nome: s.name, papel: s.role, cor: s.color })),
    // Papéis que o organizador precisa e se cada um tem etapa definida (em "Editar etapas")
    papeis: PAPEIS.filter((p) => p !== 'entrada').map((p) => ({ papel: p, etapa: etapas.find((s) => s.role === p)?.name || null })),
    status: {
      gasto_hoje: gasto,
      limite_atingido: gasto >= cfg.limite_diario_usd,
      volta_em: gasto >= cfg.limite_diario_usd ? new Date(meiaNoiteNoFuso(Date.now(), fusoDoDia(), 1)).toISOString() : null,
      pendentes,
      movidos_hoje: movidosHoje,
      ultima_varredura: cfg.ultima_varredura,
    },
    tarefa: estadoTarefa(),
    gerador: { tarefa: estadoGeracao(), modelo_padrao: MODELO_PLAYBOOK_PADRAO, orientacao_qualificado: ORIENTACAO_QUALIFICADO_PADRAO },
    movimentos: movimentos(),
  };
}

// Custo médio por lead (do histórico; sem histórico, uma conversa média de ~5 mil tokens)
function estimar(dias) {
  const cfg = lerConfig();
  const leads = leadsDoPeriodo(dias);
  const comConversa = leads.filter((l) => temDadosParaLer(l.id)).length;
  const media = get(
    `SELECT avg(tokens_entrada + tokens_cache_leitura + tokens_cache_escrita) AS e, avg(tokens_saida) AS s FROM
       (SELECT * FROM organizador_uso WHERE amb_ok(ambiente_id) ORDER BY id DESC LIMIT 200)`
  );
  const porLead = custoDaChamada(cfg.modelo, { input_tokens: Math.round(media?.e || 5000), output_tokens: Math.round(media?.s || 350) });
  return { total: leads.length, com_conversa: comConversa, custo_por_lead: porLead, custo_estimado: porLead * comConversa, modelo: cfg.modelo };
}

export default {
  name: 'organizador',
  register(app) {
    const r = Router();
    r.use(exigirLogin);
    r.use(exigirPermissao('ia'));

    r.get('/', rota((req, res) => res.json(estado())));

    r.put('/config', exigirAdmin, rota((req, res) => {
      salvarConfig(req.body || {}, { maxMsgId: maxMsgId(), maxEventoId: maxEventoId() });
      emitir('organizador', { config: true });
      res.json(estado());
    }));

    r.post('/varrer', exigirAdmin, rota(async (req, res) => {
      if (!lerConfig().ativo) throw new ErroHttp(400, 'Ligue o organizador para varrer as conversas');
      const resultado = await varrer();
      res.json({ resultado, ...estado() });
    }));

    r.get('/estimativa', rota((req, res) => {
      const dias = Math.min(365, Math.max(1, Math.round(Number(req.query.dias) || lerConfig().organizar_dias)));
      res.json(estimar(dias));
    }));

    r.post('/organizar', exigirAdmin, rota((req, res) => {
      const dias = Math.min(365, Math.max(1, Math.round(Number(req.body?.dias) || lerConfig().organizar_dias)));
      const limiteUsd = Math.min(500, Math.max(0.05, Number(req.body?.limite_usd) || 5));
      try {
        res.json({ tarefa: iniciarOrganizacao({ dias, limiteUsd, userId: req.user.id }) });
      } catch (err) { throw new ErroHttp(409, err.message); }
    }));

    r.get('/organizar', rota((req, res) => res.json({ tarefa: estadoTarefa() })));

    r.post('/organizar/aplicar', exigirAdmin, rota((req, res) => {
      const ids = Array.isArray(req.body?.lead_ids) ? req.body.lead_ids.map(Number).filter(Number.isInteger) : null;
      try {
        res.json({ tarefa: aplicarOrganizacao(ids) });
      } catch (err) { throw new ErroHttp(409, err.message); }
    }));

    r.delete('/organizar', exigirAdmin, rota((req, res) => res.json({ tarefa: cancelarOrganizacao() })));

    r.get('/movimentos', rota((req, res) => res.json({ movimentos: movimentos(Math.min(200, Number(req.query.limite) || 40)) })));

    // Desfazer move o lead de etapa: exige a permissão de editar leads (a mesma do kanban)
    r.post('/movimentos/:id/desfazer', exigirPermissao('leads_editar'), rota((req, res) => {
      const id = idValido(req.params.id);
      if (!id) throw new ErroHttp(400, 'Movimentação inválida');
      const r2 = desfazerMovimento(id, req.user.id);
      if (r2.erro) throw new ErroHttp(409, r2.erro);
      emitir('organizador', { varredura: true });
      res.json({ ok: true, movimentos: movimentos() });
    }));

    // Criar o prompt de um critério com IA: lê as conversas e as variáveis do formulário e escreve o prompt (não salva sozinho)
    r.get('/gerar-prompt/estimativa', exigirAdmin, rota((req, res) => {
      const dias = Math.min(365, Math.max(7, Math.round(Number(req.query.dias) || 60)));
      const modelo = MODELOS.some((m) => m.id === req.query.modelo) ? req.query.modelo : MODELO_PLAYBOOK_PADRAO;
      res.json(estimarGeracao({ dias, modelo }));
    }));
    r.post('/gerar-prompt', exigirAdmin, rota((req, res) => {
      const b = req.body || {};
      const criterioId = String(b.criterio_id || 'qualificado').slice(0, 40);
      const tela = b.criterio && typeof b.criterio === 'object' ? { titulo: b.criterio.titulo, prompt: b.criterio.prompt, etapa_id: b.criterio.etapa_id } : null;
      res.json({ tarefa: iniciarGeracao({ criterioId, orientacao: b.orientacao, dias: b.dias, modelo: b.modelo, criterioTela: tela }) });
    }));
    r.get('/gerar-prompt', rota((req, res) => res.json({ tarefa: estadoGeracao() })));
    r.delete('/gerar-prompt', exigirAdmin, rota((req, res) => res.json({ tarefa: dispensarGeracao() })));

    app.use('/api/organizador', r);
  },
  start() {
    iniciarRelogio();
    const cfg = lerConfig();
    console.log(`[organizador] ${cfg.ativo ? `ligado (a cada ${cfg.intervalo_min} min, limite US$ ${cfg.limite_diario_usd}/dia)` : 'desligado'}`);
  },
  stop() {
    pararRelogio();
  },
};
