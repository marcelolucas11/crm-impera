-- 036: De qual WhatsApp é cada grupo. wa_chats guarda uma linha por grupo para o CRM inteiro, sem dizer em quais números
-- ele está; por isso o kanban de grupos e a Selene mostravam os grupos de todos os números para todo mundo.
-- Só acrescenta: conversas, colunas, tags, posições e comentários continuam como estão.
--
-- Um grupo é do número quando o celular dele participa do grupo ou quando há conversa do grupo guardada por aquele número.
-- A lista certa vem do próprio WhatsApp quando o número conecta (whatsapp/gruposDoNumero.js); aqui entra só o que já se sabe.
CREATE TABLE wa_grupo_numeros (
  instance_id INTEGER NOT NULL REFERENCES wa_instances(id) ON DELETE CASCADE,
  jid TEXT NOT NULL,
  PRIMARY KEY (instance_id, jid)
);
CREATE INDEX wa_grupo_numeros_jid_idx ON wa_grupo_numeros (jid);

-- Última vez que o WhatsApp informou em quais grupos o número está (vazio = ainda não informou)
ALTER TABLE wa_instances ADD COLUMN grupos_em TEXT;

INSERT OR IGNORE INTO wa_grupo_numeros (instance_id, jid)
  SELECT DISTINCT m.instance_id, m.chat_jid FROM wa_messages m JOIN wa_instances i ON i.id = m.instance_id
   WHERE m.chat_jid LIKE '%@g.us';
-- Grupo sem conversa: por enquanto é do número que o trouxe para o CRM
INSERT OR IGNORE INTO wa_grupo_numeros (instance_id, jid)
  SELECT c.instance_id, c.jid FROM wa_chats c JOIN wa_instances i ON i.id = c.instance_id
   WHERE c.jid LIKE '%@g.us' AND NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.chat_jid = c.jid);
