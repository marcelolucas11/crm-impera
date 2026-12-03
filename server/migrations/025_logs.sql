-- 025: Logs do sistema (Equipe e integrações → Logs): erros, avisos, quedas e reinícios do CRM. Só acrescenta uma tabela.

-- Um registro por ocorrência. O mesmo erro repetido em seguida não vira outra linha: soma em "repeticoes" e atualiza
-- "ultimo_em" (e a mensagem mais recente). O nome amigável NÃO é guardado: sai do catálogo (src/catalogoErros.js) pelo
-- código, então um nome melhorado vale também para os registros antigos.
-- nivel: erro | aviso | queda | info. origem: servidor | navegador | whatsapp | ia | instagram | calendly | yayforms |
-- notificacoes | disparos. Registros com mais de LOGS_DIAS dias (padrão 30) são apagados sozinhos.
CREATE TABLE logs_sistema (
  id INTEGER PRIMARY KEY,
  criado_em TEXT NOT NULL,
  ultimo_em TEXT NOT NULL,
  nivel TEXT NOT NULL,
  origem TEXT NOT NULL,
  codigo TEXT NOT NULL,
  mensagem TEXT,
  detalhe TEXT,
  contexto TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  repeticoes INTEGER NOT NULL DEFAULT 1,
  chave TEXT
);
CREATE INDEX logs_sistema_ultimo_idx ON logs_sistema (ultimo_em);
CREATE INDEX logs_sistema_nivel_idx ON logs_sistema (nivel, ultimo_em);
