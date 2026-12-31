-- 040 (0.54.0): solicitações antigas que o CRM só conheceu depois de conectar entraram como "não lidas". O que já era de antes
-- de a conversa existir no CRM deixa de contar; as mensagens não mudam.
UPDATE ig_conversas SET nao_lidas = 0 WHERE nao_lidas > 0 AND julianday(ultima_em) < julianday(criada_em) - 1;
