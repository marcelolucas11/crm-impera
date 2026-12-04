// Regra de ouro dos ambientes: UMA IA por número.
//
//  - Cada número de WhatsApp tem um único ambiente dono (wa_instances.ambiente_id).
//  - Só a IA do ambiente dono envia por ele (Alice SDR, follow-up, lembretes, Selene) e só com
//    "Alice atende neste número" ligado (wa_instances.ia_atende). Disparos e a Selene exigem só ser o dono.
//  - Toda automação passa por autorizarEnvioAutomatico() IMEDIATAMENTE antes de cada envio (envio.js chama), não só ao
//    agendar. Se negar: nada sai, a tarefa é cancelada por quem chamou e o motivo fica no log em português.
//  - Gente da equipe (envio manual) pode usar os números do ambiente e os que outros ambientes liberaram.
import { get } from '../../db.js';
import { ambienteAtual, ambientePrincipal, donoDoNumero, numeroNoContexto, nomeDoAmbiente, contextoAtual } from '../../ambiente.js';
import { registrarLog } from '../../logs.js';

// Origens de envio que são automáticas da IA (precisam do número com a Alice ligada)
export const ORIGENS_IA = new Set(['ia', 'followup', 'lembrete']);
// Outras automações: precisam só ser do ambiente dono do número
export const ORIGENS_AUTOMATICAS = new Set([...ORIGENS_IA, 'disparo', 'alice']);

export class ErroEnvioBloqueado extends Error {
  constructor(motivo) {
    super(`Envio automático bloqueado: ${motivo}`);
    this.status = 403;
    this.bloqueado = true;
    this.temporario = false;
    this.motivo = motivo;
  }
}

// Banco sem ambientes (antes da migração, testes antigos): comportamento de antes
const semAmbientes = () => !ambientePrincipal();

/** Números em que a IA do ambiente pode atender (dono + "Alice atende" ligado), em ordem */
export function numerosDaIa(ambienteId = ambienteAtual()) {
  if (semAmbientes()) {
    return (get("SELECT group_concat(id) AS ids FROM (SELECT id FROM wa_instances ORDER BY id)")?.ids || '').split(',').filter(Boolean).map(Number);
  }
  const a = Number(ambienteId) || ambientePrincipal();
  if (!a) return [];
  return (get('SELECT group_concat(id) AS ids FROM (SELECT id FROM wa_instances WHERE COALESCE(ambiente_id, ?) = ? AND ia_atende = 1 ORDER BY id)', [ambientePrincipal(), a])?.ids || '')
    .split(',').filter(Boolean).map(Number);
}

/**
 * Pode a automação (origem) enviar por este número agora, no ambiente indicado?
 * Devolve { ok: true } ou { ok: false, motivo }.
 */
export function autorizarEnvioAutomatico({ numeroId, origem, leadId = null, ambienteId = ambienteAtual() }) {
  if (semAmbientes()) return { ok: true };
  const n = Number(numeroId);
  if (!n) return { ok: false, motivo: 'nenhum número informado' };
  // Rotina sem ambiente (não deveria acontecer): vale como o ambiente principal — nunca libera número de outra pessoa
  const amb = Number(ambienteId) || ambientePrincipal();
  const numero = get('SELECT id, name, ambiente_id, ia_atende FROM wa_instances WHERE id = ?', [n]);
  if (!numero) return { ok: false, motivo: 'o número não existe mais' };
  numero.ambiente_id = numero.ambiente_id || ambientePrincipal();
  if (numero.ambiente_id !== amb) {
    return { ok: false, motivo: `o número "${numero.name}" é do ambiente de ${nomeDoAmbiente(numero.ambiente_id) || 'outra pessoa'}, não de ${nomeDoAmbiente(amb) || 'deste ambiente'}` };
  }
  if (ORIGENS_IA.has(origem) && !numero.ia_atende) {
    return { ok: false, motivo: `"Alice atende neste número" está desligado no número "${numero.name}"` };
  }
  if (leadId) {
    const lead = get('SELECT ambiente_id FROM leads WHERE id = ?', [Number(leadId)]);
    const doLead = lead ? lead.ambiente_id ?? ambientePrincipal() : null;
    if (lead && doLead !== amb) return { ok: false, motivo: `o lead é do ambiente de ${nomeDoAmbiente(doLead) || 'outra pessoa'}` };
  }
  return { ok: true };
}

/** Confere e, se não puder, registra no log e lança ErroEnvioBloqueado (nada sai) */
export function exigirEnvioAutomatico({ numeroId, origem, leadId = null, ambienteId = ambienteAtual() }) {
  const r = autorizarEnvioAutomatico({ numeroId, origem, leadId, ambienteId });
  if (r.ok) return true;
  registrarLog({
    nivel: 'aviso', origem: 'ia', codigo: 'IA_ENVIO_BLOQUEADO',
    mensagem: `Envio automático (${origem || 'automático'}) bloqueado: ${r.motivo}`,
    contexto: { numero: numeroId, lead: leadId, ambiente: ambienteId, origem },
    agrupar: `${origem}|${numeroId}|${ambienteId}`,
  });
  console.warn(`[ambientes] envio automático bloqueado (${origem}): ${r.motivo}`);
  throw new ErroEnvioBloqueado(r.motivo);
}

/** Envio feito por uma pessoa da equipe: o número precisa ser do ambiente ou ter acesso liberado para ele */
export function exigirNumeroDoAmbiente(numeroId) {
  if (semAmbientes() || !contextoAtual()) return true;
  if (numeroNoContexto(numeroId)) return true;
  const dono = donoDoNumero(numeroId);
  const erro = new Error(`Este número é do ambiente de ${nomeDoAmbiente(dono) || 'outra pessoa'} e não foi liberado para este ambiente.`);
  erro.status = 403;
  throw erro;
}
