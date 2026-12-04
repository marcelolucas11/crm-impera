-- 029: Ambientes separados por pessoa. Cada pessoa tem o seu ambiente: WhatsApp(s), kanban, leads, Alice SDR, playbook,
-- follow-up, lembretes, organizador, Selene, Calendly e estatísticas. ADM navega entre os ambientes.
--
-- Nada é apagado. O que esta migração faz:
--  1) Tabelas novas: ambientes, quem acessa cada ambiente, acesso de outros ambientes a um número de WhatsApp ou perfil
--     do Instagram, distribuição de leads e registro de ações feitas fora do próprio ambiente.
--  2) Cargos: ADM (role admin), gerente e funcionário. Quem era administrador vira ADM; o Rodrigo vira ADM.
--  3) Um ambiente para cada pessoa. O ambiente principal (o do Marcelo) fica com tudo o que existe hoje.
--  4) Cada número de WhatsApp ganha UM ambiente dono (coluna única: nunca dois donos). Só a IA do dono envia por ele, e só
--     nos números com "Alice atende neste número" ligado.
--  5) Tarefas automáticas que sairiam por um número de outro ambiente são pausadas/canceladas (nada é apagado).
--  6) Mensagens dos números de outros ambientes deixam de ficar ligadas aos leads do ambiente principal (o ambiente do
--     Rodrigo começa do zero). A ligação antiga fica guardada em _ambientes_029_ligacoes, para poder voltar.
-- A cópia das configurações (IA, follow-up, lembretes, organizador, Calendly), o modelo base e as colunas dos outros
-- ambientes são feitos pelo servidor logo depois (src/ambiente.js → prepararAmbientes), que também grava o relatório.

-- ------------------------------------------------------------------ 1) tabelas novas

CREATE TABLE ambientes (
  id INTEGER PRIMARY KEY,
  -- Dono do ambiente (1 pessoa = 1 ambiente)
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  -- Pessoa desativada: o ambiente fica arquivado (IA desligada, só leitura para ADM). Nada é apagado.
  arquivado_em TEXT,
  arquivado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- De onde veio a configuração inicial: migracao | modelo | copia | vazio
  origem TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX ambientes_um_por_pessoa ON ambientes (user_id) WHERE user_id IS NOT NULL;

-- Acesso de uma pessoa ao ambiente de OUTRA pessoa (concedido por ADM ou gerente), com as permissões nesse ambiente.
-- ADM não precisa: vê e faz tudo em todos. O dono usa as permissões dele (users.permissoes).
CREATE TABLE ambiente_acessos (
  ambiente_id INTEGER NOT NULL REFERENCES ambientes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permissoes TEXT NOT NULL DEFAULT '{}',
  concedido_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  concedido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (ambiente_id, user_id)
);
CREATE INDEX ambiente_acessos_user_idx ON ambiente_acessos (user_id);

-- Outros ambientes com acesso a um número de WhatsApp (só atendimento humano). O dono fica em wa_instances.ambiente_id.
CREATE TABLE ambiente_numeros (
  ambiente_id INTEGER NOT NULL REFERENCES ambientes(id) ON DELETE CASCADE,
  instance_id INTEGER NOT NULL REFERENCES wa_instances(id) ON DELETE CASCADE,
  concedido_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  concedido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (ambiente_id, instance_id)
);

-- Outros ambientes com acesso a um perfil do Instagram (só atendimento humano). O dono fica em ig_perfis.ambiente_id.
CREATE TABLE ambiente_ig_perfis (
  ambiente_id INTEGER NOT NULL REFERENCES ambientes(id) ON DELETE CASCADE,
  perfil_id INTEGER NOT NULL REFERENCES ig_perfis(id) ON DELETE CASCADE,
  concedido_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  concedido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (ambiente_id, perfil_id)
);

-- Ações feitas por alguém fora do próprio ambiente (ADM no ambiente do Rodrigo, por exemplo) e ações de administração
CREATE TABLE ambiente_auditoria (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL,
  acao TEXT NOT NULL,
  detalhe TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX ambiente_auditoria_idx ON ambiente_auditoria (criado_em);
CREATE INDEX ambiente_auditoria_amb_idx ON ambiente_auditoria (ambiente_id, criado_em);

-- ------------------------------------------------------------------ 2) cargos

ALTER TABLE users ADD COLUMN cargo TEXT;
ALTER TABLE users ADD COLUMN criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Notificações no celular: cada pessoa recebe as do próprio ambiente; ADM e gerente podem ligar outros (JSON: [ids])
ALTER TABLE users ADD COLUMN notif_ambientes TEXT NOT NULL DEFAULT '[]';
UPDATE users SET cargo = CASE WHEN role = 'admin' THEN 'adm' ELSE 'funcionario' END;
-- Pedido do Marcelo: Marcelo e Rodrigo são ADM
UPDATE users SET role = 'admin', cargo = 'adm' WHERE active = 1 AND (lower(trim(name)) = 'rodrigo' OR lower(trim(name)) LIKE 'rodrigo %');

-- ------------------------------------------------------------------ 3) um ambiente por pessoa

INSERT INTO ambientes (user_id, nome, origem) SELECT id, name, 'migracao' FROM users ORDER BY id;

-- Ambiente principal: o do Marcelo (ou do primeiro ADM, se não houver Marcelo). Fica com tudo o que existe hoje.
CREATE TEMP TABLE _p AS
SELECT a.id AS id FROM ambientes a JOIN users u ON u.id = a.user_id
 ORDER BY (u.role = 'admin' AND u.active = 1) DESC,
          (lower(trim(u.name)) = 'marcelo' OR lower(trim(u.name)) LIKE 'marcelo %') DESC,
          u.id
 LIMIT 1;

INSERT INTO integration_state (name, data, updated_at)
VALUES ('ambientes', json_object('principal', (SELECT id FROM _p), 'migrado_em', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at;

-- ------------------------------------------------------------------ 4) números de WhatsApp: um dono por número

ALTER TABLE wa_instances ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
-- "Alice atende neste número" (só vale no ambiente dono)
ALTER TABLE wa_instances ADD COLUMN ia_atende INTEGER NOT NULL DEFAULT 0;
-- Entra no rodízio da distribuição de leads
ALTER TABLE wa_instances ADD COLUMN rodizio INTEGER NOT NULL DEFAULT 0;

-- Dono pelo nome do número: "MARCELO ZAP ZAP" → ambiente do Marcelo, "RODRIGO" → ambiente do Rodrigo
CREATE TEMP TABLE _dono AS
SELECT i.id AS instancia,
       (SELECT a.id FROM ambientes a JOIN users u ON u.id = a.user_id
         WHERE ' ' || lower(trim(i.name)) || ' ' LIKE '% ' || lower(
                 CASE WHEN instr(trim(u.name), ' ') > 0 THEN substr(trim(u.name), 1, instr(trim(u.name), ' ') - 1) ELSE trim(u.name) END
               ) || ' %'
         ORDER BY (a.id = (SELECT id FROM _p)) DESC, u.id LIMIT 1) AS amb
  FROM wa_instances i;

UPDATE wa_instances SET ambiente_id = COALESCE((SELECT amb FROM _dono WHERE instancia = wa_instances.id), (SELECT id FROM _p));

-- A Alice só fica ligada nos números do ambiente principal que são claramente do Marcelo (pelo nome) ou que já estavam
-- escolhidos na tela IA. Número sem dono reconhecido não fica com a IA ligada.
CREATE TEMP TABLE _ia AS
SELECT COALESCE(json_array_length(json_extract(data, '$.numero_ids')), 0) AS n, json_extract(data, '$.numero_ids') AS ids
  FROM integration_state WHERE name = 'ia';
UPDATE wa_instances SET ia_atende = 1
 WHERE ambiente_id = (SELECT id FROM _p)
   AND (
     (COALESCE((SELECT n FROM _ia), 0) = 0 AND (SELECT amb FROM _dono WHERE instancia = wa_instances.id) = (SELECT id FROM _p))
     OR wa_instances.id IN (SELECT value FROM json_each(COALESCE((SELECT ids FROM _ia), '[]')))
   );
UPDATE wa_instances SET rodizio = 1 WHERE ia_atende = 1;

-- Número novo sem dono informado fica no ambiente principal (o código sempre informa; isto é só a rede de segurança)
CREATE TRIGGER wa_instances_dono_padrao AFTER INSERT ON wa_instances WHEN NEW.ambiente_id IS NULL
BEGIN
  UPDATE wa_instances SET ambiente_id = (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes')
   WHERE id = NEW.id;
END;
-- Um número nunca fica sem dono
CREATE TRIGGER wa_instances_dono_obrigatorio BEFORE UPDATE OF ambiente_id ON wa_instances
WHEN NEW.ambiente_id IS NULL AND OLD.ambiente_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Todo número de WhatsApp precisa de um ambiente dono');
END;

-- Perfis do Instagram: um dono por perfil (o ambiente principal fica com os que existem)
ALTER TABLE ig_perfis ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
UPDATE ig_perfis SET ambiente_id = (SELECT id FROM _p);
CREATE TRIGGER ig_perfis_dono_padrao AFTER INSERT ON ig_perfis WHEN NEW.ambiente_id IS NULL
BEGIN
  UPDATE ig_perfis SET ambiente_id = (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes')
   WHERE id = NEW.id;
END;

-- ------------------------------------------------------------------ 5) dados de cada ambiente

ALTER TABLE leads ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE stages ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE stages ADD COLUMN copiada_de INTEGER;
ALTER TABLE ia_diretrizes ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE ia_conversas ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE ia_registro ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE ia_followups ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE organizador_uso ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE calendly_events ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE disparo_campanhas ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE disparo_listas ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE disparo_modelos ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;
ALTER TABLE agente_uso ADD COLUMN ambiente_id INTEGER REFERENCES ambientes(id) ON DELETE SET NULL;

UPDATE leads SET ambiente_id = (SELECT id FROM _p);
UPDATE stages SET ambiente_id = (SELECT id FROM _p);
UPDATE ia_diretrizes SET ambiente_id = (SELECT id FROM _p);
UPDATE ia_conversas SET ambiente_id = (SELECT id FROM _p);
UPDATE ia_registro SET ambiente_id = (SELECT id FROM _p);
UPDATE ia_followups SET ambiente_id = (SELECT id FROM _p);
UPDATE organizador_uso SET ambiente_id = (SELECT id FROM _p);
UPDATE calendly_events SET ambiente_id = (SELECT id FROM _p);
UPDATE disparo_campanhas SET ambiente_id = (SELECT id FROM _p);
UPDATE disparo_listas SET ambiente_id = (SELECT id FROM _p);
UPDATE disparo_modelos SET ambiente_id = (SELECT id FROM _p);
UPDATE agente_uso SET ambiente_id = COALESCE((SELECT a.id FROM ambientes a WHERE a.user_id = agente_uso.user_id), (SELECT id FROM _p));

CREATE INDEX leads_ambiente_idx ON leads (ambiente_id, created_at);
CREATE INDEX stages_ambiente_idx ON stages (ambiente_id, position);
CREATE INDEX ia_conversas_ambiente_idx ON ia_conversas (ambiente_id, status);
CREATE INDEX ia_registro_ambiente_idx ON ia_registro (ambiente_id, created_at);
CREATE INDEX ia_followups_ambiente_idx ON ia_followups (ambiente_id, status);
CREATE INDEX calendly_events_ambiente_idx ON calendly_events (ambiente_id, start_time);
CREATE INDEX wa_instances_ambiente_idx ON wa_instances (ambiente_id);

-- Rede de segurança: linha nova sem ambiente vai para o principal (o código sempre informa o ambiente)
CREATE TRIGGER leads_ambiente_padrao AFTER INSERT ON leads WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE leads SET ambiente_id = (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes') WHERE id = NEW.id; END;
CREATE TRIGGER stages_ambiente_padrao AFTER INSERT ON stages WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE stages SET ambiente_id = (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes') WHERE id = NEW.id; END;
CREATE TRIGGER ia_diretrizes_ambiente_padrao AFTER INSERT ON ia_diretrizes WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE ia_diretrizes SET ambiente_id = (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes') WHERE id = NEW.id; END;
CREATE TRIGGER ia_conversas_ambiente_padrao AFTER INSERT ON ia_conversas WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE ia_conversas SET ambiente_id = COALESCE(
  (SELECT ambiente_id FROM leads WHERE id = NEW.lead_id),
  (SELECT ambiente_id FROM wa_instances WHERE id = NEW.instance_id),
  (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes')) WHERE id = NEW.id; END;
CREATE TRIGGER ia_followups_ambiente_padrao AFTER INSERT ON ia_followups WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE ia_followups SET ambiente_id = COALESCE((SELECT ambiente_id FROM leads WHERE id = NEW.lead_id),
  (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes')) WHERE id = NEW.id; END;
CREATE TRIGGER calendly_events_ambiente_padrao AFTER INSERT ON calendly_events WHEN NEW.ambiente_id IS NULL
BEGIN UPDATE calendly_events SET ambiente_id = COALESCE((SELECT ambiente_id FROM leads WHERE id = NEW.lead_id),
  (SELECT json_extract(data, '$.principal') FROM integration_state WHERE name = 'ambientes')) WHERE uri = NEW.uri; END;

-- ------------------------------------------------------------------ 6) números de outros ambientes: nada automático sai por eles

CREATE TABLE _ambientes_029_canceladas (
  tipo TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  lead_id INTEGER,
  instance_id INTEGER,
  status_antes TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Conversas da Alice que estavam atendendo por um número de outro ambiente: pausadas (a Alice do Marcelo não fala mais lá)
INSERT INTO _ambientes_029_canceladas (tipo, ref_id, lead_id, instance_id, status_antes)
SELECT 'ia_conversa', c.id, c.lead_id, c.instance_id, c.status FROM ia_conversas c
  JOIN wa_instances i ON i.id = c.instance_id
 WHERE i.ambiente_id <> (SELECT id FROM _p) AND c.status IN ('ativa', 'erro');
UPDATE ia_conversas SET status = 'pausada', proxima_em = NULL,
       motivo = 'Ambientes separados: esta conversa é de um número de outro ambiente'
 WHERE id IN (SELECT ref_id FROM _ambientes_029_canceladas WHERE tipo = 'ia_conversa');
UPDATE ia_sugestoes SET status = 'expirada', decidida_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE status = 'pendente' AND conversa_id IN (SELECT ref_id FROM _ambientes_029_canceladas WHERE tipo = 'ia_conversa');

-- Follow-ups que sairiam por um número de outro ambiente: encerrados como "pulado" (o histórico fica)
INSERT INTO _ambientes_029_canceladas (tipo, ref_id, lead_id, instance_id, status_antes)
SELECT 'followup', f.id, f.lead_id, f.instance_id, f.status FROM ia_followups f
  JOIN wa_instances i ON i.id = f.instance_id
 WHERE i.ambiente_id <> (SELECT id FROM _p) AND f.status = 'ativo';
UPDATE ia_followups SET status = 'pulado', proximo_em = NULL, encerrado_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       motivo = 'Ambientes separados: o número deste follow-up é de outro ambiente'
 WHERE id IN (SELECT ref_id FROM _ambientes_029_canceladas WHERE tipo = 'followup');

-- Campanhas de disparo em andamento por um número de outro ambiente: pausadas
INSERT INTO _ambientes_029_canceladas (tipo, ref_id, instance_id, status_antes)
SELECT 'disparo', c.id, c.numero_id, c.status FROM disparo_campanhas c
  JOIN wa_instances i ON i.id = c.numero_id
 WHERE i.ambiente_id <> (SELECT id FROM _p) AND c.status IN ('executando', 'agendada');
UPDATE disparo_campanhas SET status = 'pausada'
 WHERE id IN (SELECT ref_id FROM _ambientes_029_canceladas WHERE tipo = 'disparo');

-- Mensagens dos números de outros ambientes: deixam de ficar ligadas aos leads do ambiente principal.
-- A ligação antiga fica guardada aqui (para voltar atrás, se precisar).
CREATE TABLE _ambientes_029_ligacoes AS
SELECT m.id AS mensagem_id, m.lead_id, m.instance_id FROM wa_messages m
  JOIN wa_instances i ON i.id = m.instance_id
 WHERE m.lead_id IS NOT NULL AND i.ambiente_id <> (SELECT id FROM _p);
UPDATE wa_messages SET lead_id = NULL WHERE id IN (SELECT mensagem_id FROM _ambientes_029_ligacoes);

DROP TABLE _p;
DROP TABLE _dono;
DROP TABLE _ia;
