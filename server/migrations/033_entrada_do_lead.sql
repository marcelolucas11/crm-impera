-- 033: Quando a pessoa realmente entrou (só acrescenta). created_at é quando o cartão foi criado no CRM: num lote
-- importado, todos ficam com a mesma data e as Estatísticas contavam como leads novos daquele dia.
--  - Yay! Forms: início do formulário, quando foi mais de 24 h antes de chegar no CRM;
--  - criado pelo Calendly: primeiro agendamento;
--  - demais: created_at.
ALTER TABLE leads ADD COLUMN entrada_em TEXT;
UPDATE leads SET entrada_em = CASE
  WHEN source = 'calendly' THEN COALESCE((SELECT min(c.booked_at) FROM calendly_events c WHERE c.lead_id = leads.id AND c.booked_at < leads.created_at), created_at)
  WHEN source = 'yayforms' AND julianday(created_at) - julianday(form_started_at) > 1 THEN form_started_at
  ELSE created_at END;
CREATE INDEX leads_entrada_idx ON leads (COALESCE(entrada_em, created_at));
