-- 030: Login seguro. Código por e-mail para trocar a senha esquecida e dois fatores (aplicativo autenticador).
-- Só acrescenta tabelas. Nenhum código fica legível aqui: do código de 6 dígitos e dos códigos reserva guarda-se só o
-- HMAC (feito com o SESSION_SECRET, que não está no banco), e o segredo do aplicativo fica cifrado. Uma cópia do banco ou
-- um backup nas mãos erradas não serve para entrar no CRM. A assistente (agente/consulta.js) não lê estas tabelas.

-- Pedidos de "esqueci minha senha". E-mail sem conta também gera uma linha (user_id nulo): o servidor faz o mesmo caminho
-- nos dois casos, e quem está tentando descobrir e-mails não vê diferença.
CREATE TABLE recuperacao_senha (
  id TEXT PRIMARY KEY,               -- aleatório; só a sessão do navegador que fez o pedido sabe qual é
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email_hmac TEXT NOT NULL,          -- para contar os pedidos por e-mail sem guardar o que foi digitado
  codigo_hmac TEXT NOT NULL,
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL,        -- milissegundos
  expira_em INTEGER NOT NULL,
  conferido_em INTEGER,              -- código certo: a partir daqui pode escolher a senha nova
  encerrado_em INTEGER               -- usado, esgotado ou substituído: não vale mais
);
CREATE INDEX recuperacao_senha_email_idx ON recuperacao_senha (email_hmac, criado_em);
CREATE INDEX recuperacao_senha_user_idx ON recuperacao_senha (user_id);

-- Dois fatores de cada pessoa. ativo_em nulo = começou a configurar e ainda não confirmou o primeiro código.
CREATE TABLE login_2fa (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  segredo TEXT NOT NULL,             -- cifrado (src/cofre.js)
  ativo_em TEXT,
  ultimo_passo INTEGER NOT NULL DEFAULT 0, -- último código aceito: o mesmo código não vale duas vezes
  erros INTEGER NOT NULL DEFAULT 0,  -- erros seguidos (zera quando acerta)
  bloqueado_ate INTEGER
);

-- Códigos reserva (para quem perdeu o celular). Cada um vale uma vez.
CREATE TABLE login_2fa_reserva (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  codigo_hmac TEXT NOT NULL,
  usado_em TEXT
);
CREATE INDEX login_2fa_reserva_idx ON login_2fa_reserva (user_id);
