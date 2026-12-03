// "Apagar do CRM": tira de vez do banco do CRM uma mensagem, várias ou a conversa inteira de um WhatsApp.
// Não mexe no celular nem no WhatsApp de ninguém (para isso existe "Apagar para todos").
// O que foi apagado fica anotado (wa_apagadas / wa_conversas_apagadas) para a importação do histórico não trazer de
// volta; mensagens novas que chegarem depois aparecem normalmente. Mídias baixadas também são apagadas do disco.
import fs from 'node:fs';
import { all, get, run, tx } from '../../db.js';
import { ErroHttp, idValido } from '../../util.js';
import { interpretarChave, filtroMensagens } from './conversas.js';
import { absoluto } from './midia.js';
import { avisar } from './instancias.js';

const MAX_POR_VEZ = 500;

// Apaga do disco as mídias que nenhuma outra mensagem usa
function apagarArquivos(caminhos) {
  for (const rel of new Set(caminhos.filter(Boolean))) {
    if (get('SELECT 1 AS x FROM wa_messages WHERE media_path = ? LIMIT 1', [rel])) continue;
    try { fs.unlinkSync(absoluto(rel)); } catch { /* já não existia */ }
  }
}

function avisarChats(linhas) {
  for (const chat of new Set(linhas.map((l) => l.chat_jid))) avisar({ chat });
}

/** Apaga do CRM as mensagens indicadas (ids das linhas). Devolve quantas saíram. */
export function apagarMensagensDoCrm(ids) {
  const lista = [...new Set((Array.isArray(ids) ? ids : [ids]).map(idValido).filter(Boolean))].slice(0, MAX_POR_VEZ);
  if (!lista.length) throw new ErroHttp(400, 'Escolha as mensagens');
  const linhas = all(
    `SELECT id, instance_id, wa_id, from_me, chat_jid, media_path FROM wa_messages WHERE id IN (${lista.map(() => '?').join(',')})`,
    lista
  );
  if (!linhas.length) throw new ErroHttp(404, 'Mensagem não encontrada');
  tx(() => {
    for (const l of linhas) {
      run('INSERT OR IGNORE INTO wa_apagadas (instance_id, wa_id, from_me) VALUES (?, ?, ?)', [l.instance_id || 0, l.wa_id, l.from_me ? 1 : 0]);
      run('DELETE FROM wa_messages WHERE id = ?', [l.id]);
    }
  });
  apagarArquivos(linhas.map((l) => l.media_path));
  avisarChats(linhas);
  return linhas.length;
}

/**
 * Apaga do CRM a conversa inteira de um WhatsApp (numero) — sem número, de todos.
 * As mensagens até agora não voltam pela importação; a conversa reaparece se chegar mensagem nova.
 */
export function apagarConversaDoCrm(chave, numero, userId = null) {
  const c = interpretarChave(chave);
  const { where, params } = filtroMensagens(c, numero);
  const linhas = all(`SELECT m.id, m.instance_id, m.chat_jid, m.timestamp, m.media_path FROM wa_messages m WHERE ${where}`, params);
  if (!linhas.length) return 0;
  // Até onde cada conversa (número + identificador) foi apagada
  const ate = new Map();
  for (const l of linhas) {
    const k = `${l.instance_id || 0}|${l.chat_jid}`;
    if (!ate.has(k) || l.timestamp > ate.get(k)) ate.set(k, l.timestamp);
  }
  tx(() => {
    for (const [k, horario] of ate) {
      const [inst, jid] = [Number(k.split('|')[0]), k.slice(k.indexOf('|') + 1)];
      run(
        `INSERT INTO wa_conversas_apagadas (instance_id, jid, ate, user_id) VALUES (?, ?, ?, ?)
         ON CONFLICT(instance_id, jid) DO UPDATE SET ate = MAX(wa_conversas_apagadas.ate, excluded.ate),
           apagada_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), user_id = excluded.user_id`,
        [inst, jid, horario, userId]
      );
    }
    for (let i = 0; i < linhas.length; i += MAX_POR_VEZ) {
      const fatia = linhas.slice(i, i + MAX_POR_VEZ).map((l) => l.id);
      run(`DELETE FROM wa_messages WHERE id IN (${fatia.map(() => '?').join(',')})`, fatia);
    }
    // Sem nenhuma mensagem em número nenhum: a conversa também sai da lista de não lidas
    const jids = [...new Set(linhas.map((l) => l.chat_jid))];
    for (const jid of jids) {
      if (!get('SELECT 1 AS x FROM wa_messages WHERE chat_jid = ? LIMIT 1', [jid])) run('UPDATE wa_chats SET marked_unread = 0 WHERE jid = ?', [jid]);
    }
  });
  apagarArquivos(linhas.map((l) => l.media_path));
  avisarChats(linhas);
  return linhas.length;
}
