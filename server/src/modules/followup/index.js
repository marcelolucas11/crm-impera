// Módulo de follow-up: quantos e quais leads estão sem contato há mais tempo que o limite
import { Router } from 'express';
import { config } from '../../config.js';
import { get, all } from '../../db.js';
import { exigirLogin, TELAS_COM_LEADS } from '../auth/middleware.js';
import { temPermissao } from '../auth/permissoes.js';
import { responderJson } from '../../cache.js';

// Atrasado = etapa em andamento e sem contato há mais de FOLLOWUP_HORAS (a mesma regra dos cartões do kanban)
const ATRASADO = `s.kind = 'open' AND (julianday('now') - julianday(COALESCE(l.last_contact_at, l.created_at))) * 24 > ?`;

// Contadores do topo (abas Kanban e WhatsApp). A tela pede a cada poucos segundos em todas as abas abertas:
// antes isto montava a ficha completa de todos os leads só para contar; agora são consultas diretas e o resultado é
// reaproveitado até mudar algo no banco.
function calcularResumo() {
  const horas = config.followupHours;
  const atrasados = get(`SELECT count(*) AS n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE ${ATRASADO} AND amb_ok(l.ambiente_id)`, [horas]).n;
  const lista = all(
    `SELECT l.id, l.name, l.phone, s.name AS stage_name, u.name AS owner_name, COALESCE(l.last_contact_at, l.created_at) AS last_activity_at
       FROM leads l JOIN stages s ON s.id = l.stage_id LEFT JOIN users u ON u.id = l.owner_id
      WHERE ${ATRASADO} AND amb_ok(l.ambiente_id)
      ORDER BY last_activity_at ASC LIMIT 50`,
    [horas]
  );
  const aguardando = get("SELECT count(*) n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE s.kind = 'open' AND l.waiting_since IS NOT NULL AND amb_ok(l.ambiente_id)").n;
  const conversasNaoLidas = get(
    // Como no WhatsApp: conversas silenciadas ou arquivadas não contam no contador
    `SELECT count(DISTINCT COALESCE('l' || lead_id, chat_jid)) n FROM wa_messages
      WHERE from_me = 0 AND read_at IS NULL AND hidden_at IS NULL AND num_ok(instance_id)
        AND chat_jid NOT IN (SELECT jid FROM wa_chats WHERE archived = 1 OR muted_until > ?)`,
    [new Date().toISOString()]
  ).n;
  return { horas, atrasados, lista, aguardando, conversas_nao_lidas: conversasNaoLidas };
}

export default {
  name: 'followup',
  register(app) {
    const r = Router();
    r.use(exigirLogin);

    // Os contadores aparecem no topo de todos; os nomes e telefones da lista, só para quem usa alguma tela com leads
    r.get('/resumo', (req, res) => {
      const veLeads = TELAS_COM_LEADS.some((c) => temPermissao(req.user, c));
      responderJson(req, res, { chave: `followup|resumo|${veLeads}`, tabelas: ['leads', 'stages', 'users', 'wa_messages', 'wa_chats', 'wa_instances', 'ambiente_numeros'], ttlMs: 20000 },
        () => (veLeads ? calcularResumo() : { ...calcularResumo(), lista: [] }));
    });

    app.use('/api/followup', r);
  },
};
