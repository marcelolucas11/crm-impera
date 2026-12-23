// De qual WhatsApp é cada grupo (wa_grupo_numeros, migração 036). Cada ambiente vê só os grupos dos números dele: os que o
// celular participa e os que têm conversa guardada por aquele número. Grupo com dois números da empresa aparece para os dois.
import { all, get, run, tx, agora } from '../../db.js';
import { ambienteAtual } from '../../ambiente.js';
import { emitir } from '../../tempoReal.js';
import { avisar, estado } from './instancias.js';
import { anotarPedido } from './quedas.js';

const VALIDADE_MS = 6 * 3600000; // o número cai e volta várias vezes por dia: não pergunta a cada volta

/** Condição SQL: o grupo é de um número do ambiente atual (fora de um ambiente não filtra) */
export const grupoDaquiSql = (coluna) => `(amb() IS NULL OR ${coluna} IN (SELECT jid FROM wa_grupo_numeros WHERE num_ok(instance_id)))`;

export const grupoEhDaqui = (jid) => ambienteAtual() === null
  || Boolean(get('SELECT 1 AS ok FROM wa_grupo_numeros WHERE jid = ? AND num_ok(instance_id) LIMIT 1', [jid]));

/** Condição SQL: o contato (tabela wa_contacts, sem apelido) tem conversa num número do ambiente atual */
export const CONTATO_DAQUI = '(amb() IS NULL OR EXISTS (SELECT 1 FROM wa_messages mc WHERE mc.chat_jid = wa_contacts.jid AND num_ok(mc.instance_id)))';

export function registrarGrupo(numeroId, jid) {
  if (numeroId) run('INSERT INTO wa_grupo_numeros (instance_id, jid) VALUES (?, ?) ON CONFLICT DO NOTHING', [numeroId, jid]);
}

/**
 * Pergunta ao WhatsApp em quais grupos o número está e acerta a lista dele. Sai da lista o grupo em que o celular não está
 * mais e que não tem conversa guardada por este número. Nenhuma conversa é apagada.
 */
export async function sincronizarGrupos(numeroId, sock) {
  const ultima = get('SELECT grupos_em FROM wa_instances WHERE id = ?', [numeroId])?.grupos_em;
  if (ultima && Date.now() - new Date(ultima).getTime() < VALIDADE_MS) return false;
  anotarPedido(estado(numeroId), 'grupos');
  const participa = new Set(Object.keys(await sock.groupFetchAllParticipating() || {}));
  // Resposta vazia pode ser falha do WhatsApp: não tira nada por causa dela
  if (!participa.size) return false;
  tx(() => {
    for (const jid of participa) registrarGrupo(numeroId, jid);
    const semConversa = all(
      `SELECT g.jid FROM wa_grupo_numeros g WHERE g.instance_id = ?
          AND NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.instance_id = g.instance_id AND m.chat_jid = g.jid)`,
      [numeroId]
    );
    for (const { jid } of semConversa) if (!participa.has(jid)) run('DELETE FROM wa_grupo_numeros WHERE instance_id = ? AND jid = ?', [numeroId, jid]);
    run('UPDATE wa_instances SET grupos_em = ? WHERE id = ?', [agora(), numeroId]);
  });
  avisar({ chats: true });
  emitir('grupos', { mudou: true });
  return true;
}
