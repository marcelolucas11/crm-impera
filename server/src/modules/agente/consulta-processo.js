// Processo da consulta de leitura da Alice (consulta.js): conexão própria SOMENTE LEITURA.
// É um processo separado (não uma thread) porque só um processo pode ser interrompido no meio de uma consulta
// pesada do SQLite: passou do tempo, o CRM mata este processo e nada fica rodando escondido.
import { DatabaseSync } from 'node:sqlite';

// Ambientes: antes da consulta, cada tabela com dados de ambiente ganha uma VISÃO TEMPORÁRIA com o mesmo nome, só com
// as linhas do ambiente da Selene (o SQLite procura o nome primeiro nas temporárias). "main." e "temp." são recusados
// pela conferência (consulta.js), então não dá para passar por cima.
function filtrarPorAmbiente(db, { id, principal, numeros = [], perfis = [] }) {
  const n = (v) => Number(v) || 0;
  const A = n(id);
  const P = n(principal);
  const lista = (ids) => (ids.length ? ids.map(n).join(',') : 'NULL');
  const NUM = lista(numeros);
  const PERF = lista(perfis);
  const amb = (col = 'ambiente_id') => `COALESCE(${col}, ${P}) = ${A}`;
  const LEADS = `SELECT id FROM main.leads WHERE ${amb()}`;
  const GRUPOS = `SELECT jid FROM main.wa_grupo_numeros WHERE instance_id IN (${NUM})`;
  const existe = new Set(db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const visoes = {
    leads: `SELECT * FROM main.leads WHERE ${amb()}`,
    stages: `SELECT * FROM main.stages WHERE ${amb()}`,
    ia_diretrizes: `SELECT * FROM main.ia_diretrizes WHERE ${amb()}`,
    ia_conversas: `SELECT * FROM main.ia_conversas WHERE ${amb()}`,
    ia_registro: `SELECT * FROM main.ia_registro WHERE ${amb()}`,
    ia_followups: `SELECT * FROM main.ia_followups WHERE ${amb()}`,
    organizador_uso: `SELECT * FROM main.organizador_uso WHERE ${amb()}`,
    calendly_events: `SELECT * FROM main.calendly_events WHERE ${amb()}`,
    disparo_campanhas: `SELECT * FROM main.disparo_campanhas WHERE ${amb()}`,
    disparo_listas: `SELECT * FROM main.disparo_listas WHERE ${amb()}`,
    disparo_modelos: `SELECT * FROM main.disparo_modelos WHERE ${amb()}`,
    disparo_fila: `SELECT * FROM main.disparo_fila WHERE campanha_id IN (SELECT id FROM main.disparo_campanhas WHERE ${amb()})`,
    disparo_lista_membros: `SELECT * FROM main.disparo_lista_membros WHERE lista_id IN (SELECT id FROM main.disparo_listas WHERE ${amb()})`,
    ia_sugestoes: `SELECT * FROM main.ia_sugestoes WHERE conversa_id IN (SELECT id FROM main.ia_conversas WHERE ${amb()})`,
    lead_events: `SELECT * FROM main.lead_events WHERE lead_id IN (${LEADS})`,
    organizador_movimentos: `SELECT * FROM main.organizador_movimentos WHERE lead_id IN (${LEADS})`,
    ia_lembretes: `SELECT * FROM main.ia_lembretes WHERE lead_id IN (${LEADS})`,
    push_lembretes: `SELECT * FROM main.push_lembretes WHERE lead_id IN (${LEADS})`,
    webhook_events: `SELECT * FROM main.webhook_events WHERE lead_id IN (${LEADS})`,
    wa_instances: `SELECT * FROM main.wa_instances WHERE id IN (${NUM})`,
    wa_messages: `SELECT * FROM main.wa_messages WHERE instance_id IN (${NUM})`,
    wa_apagadas: `SELECT * FROM main.wa_apagadas WHERE instance_id IN (${NUM})`,
    wa_conversas_apagadas: `SELECT * FROM main.wa_conversas_apagadas WHERE instance_id IN (${NUM})`,
    wa_contacts: `SELECT c.* FROM main.wa_contacts c WHERE EXISTS (SELECT 1 FROM main.wa_messages m WHERE m.chat_jid = c.jid AND m.instance_id IN (${NUM}))`,
    wa_chats: `SELECT c.* FROM main.wa_chats c WHERE c.jid IN (${GRUPOS}) OR EXISTS (SELECT 1 FROM main.wa_messages m WHERE m.chat_jid = c.jid AND m.instance_id IN (${NUM}))`,
    wa_grupo_numeros: `SELECT * FROM main.wa_grupo_numeros WHERE instance_id IN (${NUM})`,
    wa_grupo_comentarios: `SELECT * FROM main.wa_grupo_comentarios WHERE jid IN (${GRUPOS})`,
    ig_perfis: `SELECT * FROM main.ig_perfis WHERE id IN (${PERF})`,
    ig_contatos: `SELECT * FROM main.ig_contatos WHERE perfil_id IN (${PERF})`,
    ig_conversas: `SELECT * FROM main.ig_conversas WHERE perfil_id IN (${PERF})`,
    ig_mensagens: `SELECT * FROM main.ig_mensagens WHERE conversa_id IN (SELECT id FROM main.ig_conversas WHERE perfil_id IN (${PERF}))`,
    ig_ia: `SELECT * FROM main.ig_ia WHERE conversa_id IN (SELECT id FROM main.ig_conversas WHERE perfil_id IN (${PERF}))`,
    ig_ia_sugestoes: `SELECT * FROM main.ig_ia_sugestoes WHERE conversa_id IN (SELECT id FROM main.ig_conversas WHERE perfil_id IN (${PERF}))`,
    ig_conta_diaria: `SELECT * FROM main.ig_conta_diaria WHERE perfil_id IN (${PERF})`,
    ig_posts: `SELECT * FROM main.ig_posts WHERE perfil_id IN (${PERF})`,
    ig_publico: `SELECT * FROM main.ig_publico WHERE perfil_id IN (${PERF})`,
    ig_comentarios: `SELECT * FROM main.ig_comentarios WHERE perfil_id IN (${PERF})`,
    ig_anuncios: `SELECT * FROM main.ig_anuncios WHERE perfil_id IN (${PERF})`,
    ig_relatorios: `SELECT * FROM main.ig_relatorios WHERE perfil_id IN (${PERF})`,
    ig_registro: `SELECT * FROM main.ig_registro WHERE perfil_id IN (${PERF})`,
  };
  for (const [tabela, sql] of Object.entries(visoes)) {
    if (existe.has(tabela)) db.exec(`CREATE TEMP VIEW "${tabela}" AS ${sql}`);
  }
}

process.once('message', ({ arquivo, sql, max, ambiente }) => {
  let resposta;
  try {
    const db = new DatabaseSync(arquivo, { readOnly: true });
    if (ambiente?.id) filtrarPorAmbiente(db, ambiente);
    db.exec('PRAGMA query_only = ON');
    const st = db.prepare(sql);
    const linhas = [];
    let mais = false;
    for (const l of st.iterate()) {
      if (linhas.length >= max) { mais = true; break; }
      linhas.push(Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v instanceof Uint8Array ? `[${v.length} bytes]` : v])));
    }
    db.close();
    resposta = { linhas, mais };
  } catch (e) {
    resposta = { erro: e.message };
  }
  process.send(resposta, () => process.exit(0));
});
