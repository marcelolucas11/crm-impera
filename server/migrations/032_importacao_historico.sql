-- 032: Importação do histórico do WhatsApp (só acrescenta).
-- Liga/desliga a importação automática em cada número (o botão "Importar histórico" continua funcionando).
ALTER TABLE wa_instances ADD COLUMN historico_auto INTEGER NOT NULL DEFAULT 1;
-- Última vez em que o celular não respondeu ao pedido desta conversa: ela é pulada por 24 h, para a importação seguir adiante.
ALTER TABLE wa_chats ADD COLUMN history_try_at TEXT;
