-- 031: Mensagem da Alice que não saiu porque o número estava sem conexão (só acrescenta).
-- JSON { mensagens, acao, motivo, resumo, aviso_horario, desde }: sai de novo quando o número volta, sem chamar a IA outra vez.
ALTER TABLE ia_conversas ADD COLUMN envio_pendente TEXT;
