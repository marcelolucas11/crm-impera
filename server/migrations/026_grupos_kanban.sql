-- 026: Kanban de grupos do WhatsApp (WhatsApp → botão "Grupos"): colunas, posição de cada grupo, tags com cor e
-- comentários da equipe. Só acrescenta tabelas novas.

-- Colunas criadas pela equipe. Grupo sem coluna fica em "Novos grupos" (coluna fixa da tela, não guardada aqui).
CREATE TABLE wa_grupo_colunas (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT '#d7b870',
  posicao INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Onde cada grupo está (só grupos que já foram mexidos: os outros estão em "Novos grupos").
-- oculto = tirado do kanban (grupo que não é de cliente); volta com "Mostrar ocultos".
CREATE TABLE wa_grupo_cards (
  jid TEXT PRIMARY KEY,
  coluna_id INTEGER REFERENCES wa_grupo_colunas(id) ON DELETE SET NULL,
  posicao INTEGER NOT NULL DEFAULT 0,
  oculto INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX wa_grupo_cards_coluna_idx ON wa_grupo_cards (coluna_id, posicao);

-- Tags dos cartões (nome e cor escolhidos pela equipe)
CREATE TABLE wa_grupo_tags (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
  cor TEXT NOT NULL DEFAULT '#d7b870',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE wa_grupo_card_tags (
  jid TEXT NOT NULL,
  tag_id INTEGER NOT NULL REFERENCES wa_grupo_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (jid, tag_id)
);
CREATE INDEX wa_grupo_card_tags_tag_idx ON wa_grupo_card_tags (tag_id);

-- Comentários da equipe em cada grupo (todos os usuários veem)
CREATE TABLE wa_grupo_comentarios (
  id INTEGER PRIMARY KEY,
  jid TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  texto TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  editado_em TEXT
);
CREATE INDEX wa_grupo_comentarios_jid_idx ON wa_grupo_comentarios (jid, created_at);
