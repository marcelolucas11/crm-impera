-- 024: Lembretes de reunião para a equipe (notificação no celular antes da reunião). Só acrescenta uma tabela nova.

-- Um registro por reunião + horário da reunião + lembrete (minutos antes). Reagendou: o horário muda e os lembretes
-- valem de novo para o novo horário.
-- status: enviando | enviado | sem_aparelhos | pulado (passou da hora, já saiu um mais próximo...) | erro
CREATE TABLE push_lembretes (
  id INTEGER PRIMARY KEY,
  evento_uri TEXT NOT NULL,
  inicio TEXT NOT NULL,
  minutos INTEGER NOT NULL,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'enviando',
  detalhe TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (evento_uri, inicio, minutos)
);
CREATE INDEX push_lembretes_criado_idx ON push_lembretes (created_at);
