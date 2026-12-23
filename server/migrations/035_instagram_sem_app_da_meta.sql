-- 035: O Instagram liga só pelo login (aba Instagram → Conectar). Saem os restos da conexão antiga, que nada mais lê:
-- dados do app da Meta, cookies do motor anterior e a tabela dos links temporários de arquivo.
-- Conversas, mensagens, leads, métricas, comentários, anúncios e o token das estatísticas continuam como estão.
UPDATE integration_state
   SET data = json_remove(data, '$.app_id', '$.app_secret', '$.config_id', '$.verify_token', '$.versao_api', '$.limpeza_em')
 WHERE name = 'instagram';
DELETE FROM integration_state WHERE name GLOB 'instagram_login_*';
DELETE FROM ig_credenciais WHERE chave GLOB 'login:*';
UPDATE ig_perfis SET config = json_remove(config, '$.direct_motor', '$.login_intervalo_seg');
-- A Alice não tem mais prazo de 24 h: quem estava parado por isso volta a ser atendido quando escrever de novo
UPDATE ig_ia SET status = 'ativa', motivo = NULL, proxima_em = NULL WHERE status = 'janela_fechada';
DROP TABLE IF EXISTS ig_envios_publicos;
