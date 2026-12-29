-- 038: O horário das reuniões do formulário passou a vir do próprio Yay! Forms (0.51.0), sem o Google Agenda.
-- Apaga a chave da conta de serviço do Google, se alguém chegou a guardar. A coluna calendly_events.google_id fica vazia:
-- tirá-la impediria voltar para a versão anterior.
DELETE FROM integration_state WHERE name = 'agenda_google' OR name LIKE 'agenda_google@%';
