-- 028: Kanban de grupos com o setup de cada usuário. Colunas, tags, onde cada grupo está e grupos ocultos passam a ser
-- de cada pessoa (cada um organiza do seu jeito). Os comentários continuam da equipe: todos veem.
--
-- Nenhum dado é apagado: as tabelas de antes (wa_grupo_colunas, wa_grupo_cards, wa_grupo_tags, wa_grupo_card_tags)
-- ficam guardadas como estavam. Cada usuário que já existe recebe uma cópia do kanban como estava, para continuar dali.
-- Usuário criado depois começa só com "Novos grupos".

CREATE TABLE wa_gk_colunas (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT '#d7b870',
  posicao INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  copiada_de INTEGER -- coluna do kanban antigo (só nas cópias feitas por esta migração)
);
CREATE INDEX wa_gk_colunas_user_idx ON wa_gk_colunas (user_id, posicao);

-- Onde cada grupo está para cada usuário (só grupos que ele já mexeu: os outros estão em "Novos grupos")
CREATE TABLE wa_gk_cards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jid TEXT NOT NULL,
  coluna_id INTEGER REFERENCES wa_gk_colunas(id) ON DELETE SET NULL,
  posicao INTEGER NOT NULL DEFAULT 0,
  oculto INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, jid)
);
CREATE INDEX wa_gk_cards_coluna_idx ON wa_gk_cards (coluna_id, posicao);

-- Tags de cada usuário (o mesmo nome pode existir para pessoas diferentes)
CREATE TABLE wa_gk_tags (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nome TEXT NOT NULL COLLATE NOCASE,
  cor TEXT NOT NULL DEFAULT '#d7b870',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  copiada_de INTEGER,
  UNIQUE (user_id, nome)
);

CREATE TABLE wa_gk_card_tags (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jid TEXT NOT NULL,
  tag_id INTEGER NOT NULL REFERENCES wa_gk_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, jid, tag_id)
);
CREATE INDEX wa_gk_card_tags_tag_idx ON wa_gk_card_tags (tag_id);

-- Cópia do kanban de antes para cada usuário
INSERT INTO wa_gk_colunas (user_id, nome, cor, posicao, created_at, copiada_de)
  SELECT u.id, c.nome, c.cor, c.posicao, c.created_at, c.id FROM users u CROSS JOIN wa_grupo_colunas c;

INSERT INTO wa_gk_cards (user_id, jid, coluna_id, posicao, oculto, updated_at)
  SELECT u.id, k.jid,
         (SELECT n.id FROM wa_gk_colunas n WHERE n.user_id = u.id AND n.copiada_de = k.coluna_id),
         k.posicao, k.oculto, k.updated_at
    FROM users u CROSS JOIN wa_grupo_cards k;

INSERT INTO wa_gk_tags (user_id, nome, cor, created_at, copiada_de)
  SELECT u.id, t.nome, t.cor, t.created_at, t.id FROM users u CROSS JOIN wa_grupo_tags t;

INSERT INTO wa_gk_card_tags (user_id, jid, tag_id)
  SELECT n.user_id, ct.jid, n.id FROM wa_grupo_card_tags ct JOIN wa_gk_tags n ON n.copiada_de = ct.tag_id;
