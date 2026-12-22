-- 034: Arquivos nos comentários da equipe (kanban de grupos). Só acrescenta.
-- O arquivo fica em FILES_DIR/grupos/AAAA-MM/; aqui ficam o nome original, o tamanho e de qual comentário ele é.
-- comentario_id NULL = enviado, mas o comentário ainda não foi publicado (abandonado há mais de 24 h é apagado).
CREATE TABLE wa_grupo_anexos (
  id INTEGER PRIMARY KEY,
  comentario_id INTEGER REFERENCES wa_grupo_comentarios(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  caminho TEXT NOT NULL,
  tamanho INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX wa_grupo_anexos_comentario_idx ON wa_grupo_anexos (comentario_id);
