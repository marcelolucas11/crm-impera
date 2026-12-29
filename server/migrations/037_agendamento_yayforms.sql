-- 037: Reunião marcada pelo próprio Yay! Forms (campo "Agendamento"), que vai direto para o Google Agenda. Só acrescenta.
--
-- A reserva entra na mesma tabela das reuniões do Calendly, então kanban, Alice, lembretes, notificações e estatísticas a
-- reconhecem sem regra nova. O webhook do formulário só diz que a pessoa reservou, sem dia nem hora: até o Google Agenda
-- informar, start_time fica VAZIO (''). Vazio é menor que qualquer data, então as buscas por reuniões futuras ou de um
-- período não trazem a reserva sem horário.
ALTER TABLE calendly_events ADD COLUMN origem TEXT NOT NULL DEFAULT 'calendly'; -- calendly | yayforms
ALTER TABLE calendly_events ADD COLUMN codigo_reserva TEXT; -- o código que o Yay! Forms manda no lugar do horário
ALTER TABLE calendly_events ADD COLUMN google_id TEXT; -- evento do Google Agenda ligado a esta reserva
ALTER TABLE calendly_events ADD COLUMN avisado_em TEXT; -- quando a Alice e as notificações souberam da reserva
CREATE UNIQUE INDEX calendly_events_google_idx ON calendly_events (google_id) WHERE google_id IS NOT NULL;
