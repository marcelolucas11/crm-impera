-- 039 (0.53.0): Direct do Instagram com as pastas do app e histórico de 90 dias. Só acrescenta colunas.

-- Pasta da conversa no app: principal | geral | solicitacoes | ocultas. Substitui a coluna "pendente", que nada mais lê.
ALTER TABLE ig_conversas ADD COLUMN pasta TEXT NOT NULL DEFAULT 'principal';
UPDATE ig_conversas SET pasta = 'solicitacoes' WHERE pendente = 1;

-- Histórico: quando a conversa terminou de ser importada (vazio = ainda na fila) e de onde continuar para trás
-- (vazio, com historico_em preenchido = não há nada mais antigo no Instagram)
ALTER TABLE ig_conversas ADD COLUMN historico_em TEXT;
ALTER TABLE ig_conversas ADD COLUMN historico_cursor TEXT;

-- O que a Alice entendeu de quem escreveu: lead | cliente | pessoal | outro | indefinido
ALTER TABLE ig_ia ADD COLUMN tipo_contato TEXT;
