// Guarda pequenas informações de estado das integrações (conta conectada, última sincronização, erros)
//
// Algumas são de cada ambiente (configuração da Alice SDR, follow-up, lembretes, organizador, Calendly...): ficam em
// "<nome>@<ambiente>" e são lidas/gravadas no ambiente em que o código está rodando (sem ambiente: o principal).
// As outras (Yay! Forms, app da Meta, chave global da IA, logs...) são da empresa e valem para todos.
import { get, run } from './db.js';
import { lerJson } from './events.js';
import { ambienteAtual, ambientePrincipal } from './ambiente.js';

export const ESTADOS_POR_AMBIENTE = new Set([
  'ia', 'ia_protecao', 'ia_followup', 'ia_followup_ritmo', 'ia_lembretes', 'organizador', 'calendly', 'agenda_google',
  'notificacoes_lembretes', 'disparos_yayforms',
]);

/** Nome real no banco: "ia" → "ia@3" dentro do ambiente 3 */
export function chaveDoEstado(nome, ambienteId = undefined) {
  if (!ESTADOS_POR_AMBIENTE.has(nome)) return nome;
  const a = ambienteId === undefined ? ambienteAtual() ?? ambientePrincipal() : ambienteId;
  return a ? `${nome}@${a}` : nome;
}

export function lerEstado(nome, { ambienteId } = {}) {
  return lerJson(get('SELECT data FROM integration_state WHERE name = ?', [chaveDoEstado(nome, ambienteId)])?.data);
}

export function salvarEstado(nome, dados, { ambienteId } = {}) {
  const atual = lerEstado(nome, { ambienteId });
  const novo = { ...atual, ...dados };
  run(
    `INSERT INTO integration_state (name, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    [chaveDoEstado(nome, ambienteId), JSON.stringify(novo), new Date().toISOString()]
  );
  return novo;
}

/** Troca o estado inteiro (sem juntar com o que havia) — usado ao aplicar modelo ou copiar de outro ambiente */
export function substituirEstado(nome, dados, { ambienteId } = {}) {
  run(
    `INSERT INTO integration_state (name, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    [chaveDoEstado(nome, ambienteId), JSON.stringify(dados || {}), new Date().toISOString()]
  );
}
