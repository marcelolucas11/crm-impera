-- 027: WhatsApps separados e apagar do CRM. Nenhum dado é apagado por esta migração.
--
-- 1) Cada número guarda a SUA cópia de cada mensagem. Antes a mensagem era única por (wa_id, from_me): num grupo com os
--    dois números da empresa, a mensagem de um terceiro ficava guardada só para o número que recebeu primeiro, e a que
--    um número mandava aparecia de novo como "recebida" pelo outro na mesma conversa. Agora é única por número.
CREATE UNIQUE INDEX wa_messages_unico_por_numero ON wa_messages (COALESCE(instance_id, 0), wa_id, from_me);
DROP INDEX IF EXISTS wa_messages_unique;

-- 2) Mensagens apagadas do CRM (botão "Apagar do CRM"): a importação do histórico não traz de volta.
CREATE TABLE wa_apagadas (
  instance_id INTEGER NOT NULL DEFAULT 0,
  wa_id TEXT NOT NULL,
  from_me INTEGER NOT NULL DEFAULT 0,
  apagada_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (instance_id, wa_id, from_me)
);

-- 3) Conversas apagadas do CRM: mensagens até "ate" não voltam pela importação; as novas aparecem normalmente.
CREATE TABLE wa_conversas_apagadas (
  instance_id INTEGER NOT NULL DEFAULT 0,
  jid TEXT NOT NULL,
  ate TEXT NOT NULL,
  apagada_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (instance_id, jid)
);
