// Ambientes (0.43.0): cada pessoa tem o seu WhatsApp, Alice SDR, kanban, Selene... A Alice do Marcelo NUNCA envia pelo
// número do Rodrigo; ninguém abre dado de outro ambiente pelo id; gerente só dá o que tem; distribuição dos leads;
// transferência; mesmo contato em dois ambientes; consulta livre da Selene presa ao ambiente; chave própria.
import { prepararBanco } from './ajuda.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

let db;
let amb;
let M; // ambiente do Marcelo (principal)
let R; // ambiente do Rodrigo
let A; // ambiente da Ana (funcionária)
let servidor;
let base;
let usuarioAtual = 1;

const LEAD_TEL = '5511955550001';

before(async () => {
  db = await prepararBanco();
  db.run(`INSERT INTO users (id, name, email, password_hash, role, cargo, permissoes) VALUES
    (1, 'Marcelo', 'marcelo@t.com', 'x', 'admin', 'adm', '{}'),
    (2, 'Rodrigo', 'rodrigo@t.com', 'x', 'admin', 'adm', '{}'),
    (3, 'Ana', 'ana@t.com', 'x', 'member', 'funcionario', '{"kanban":true,"whatsapp":true}'),
    (4, 'Gina', 'gina@t.com', 'x', 'member', 'gerente', '{"kanban":true,"whatsapp":true,"leads_editar":true,"disparos":false,"configurar":false}')`);
  db.run("INSERT INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'RODRIGO')");
  amb = await import('../src/ambiente.js');
  const { prepararAmbientes } = await import('../src/modules/ambientes/preparar.js');
  prepararAmbientes();
  amb.recarregarAmbientes();
  M = amb.ambienteDoUsuario(1);
  R = amb.ambienteDoUsuario(2);
  A = amb.ambienteDoUsuario(3);
  // O número do Rodrigo é do ambiente dele; a Alice atende nos dois números, cada uma no seu
  db.run('UPDATE wa_instances SET ambiente_id = ?, ia_atende = 1, rodizio = 1 WHERE id = 2', [R]);
  db.run('UPDATE wa_instances SET ia_atende = 1, rodizio = 1 WHERE id = 1');
  amb.recarregarAmbientes();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: usuarioAtual }; next(); });
  for (const nome of ['auth', 'users', 'stages', 'leads', 'whatsapp', 'ambientes']) {
    const mod = await import(`../src/modules/${nome}/index.js`);
    mod.default.register(app);
  }
  servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});
after(() => servidor?.close());

async function pedir(caminho, { metodo = 'GET', corpo, usuario = 1, ambiente = null } = {}) {
  usuarioAtual = usuario;
  const headers = {};
  if (corpo) headers['Content-Type'] = 'application/json';
  if (ambiente) headers['X-Ambiente'] = String(ambiente);
  const r = await fetch(`${base}${caminho}`, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  let dados = null;
  try { dados = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, dados };
}

const primeiraEtapa = (ambiente) => db.get("SELECT id FROM stages WHERE ambiente_id = ? AND kind = 'open' ORDER BY position LIMIT 1", [ambiente]).id;
function leadEm(ambiente, { nome = 'Lead', telefone = LEAD_TEL } = {}) {
  return Number(db.run('INSERT INTO leads (name, phone, stage_id, ambiente_id) VALUES (?, ?, ?, ?)', [nome, telefone, primeiraEtapa(ambiente), ambiente]).lastInsertRowid);
}

test('preparação: cada pessoa tem o seu ambiente, o principal é do ADM e o do Rodrigo nasce sem leads e com a Alice desligada', async () => {
  assert.ok(M && R && A);
  assert.equal(new Set([M, R, A]).size, 3);
  assert.equal(amb.ambientePrincipal(), M);
  // Colunas do modelo base em todos os ambientes
  for (const a of [M, R, A]) assert.ok(db.get("SELECT count(*) n FROM stages WHERE ambiente_id = ? AND kind = 'open'", [a]).n > 0);
  assert.equal(db.get('SELECT count(*) n FROM leads WHERE ambiente_id = ?', [R]).n, 0);
  const { lerConfig } = await import('../src/modules/ia/config.js');
  assert.equal(amb.noAmbiente(R, () => lerConfig().ativo), false);
});

test('regra de ouro: a Alice do Marcelo não envia nada pelo número do Rodrigo (o envio é barrado antes de sair)', async () => {
  const aut = await import('../src/modules/whatsapp/autorizacao.js');
  const envio = await import('../src/modules/whatsapp/envio.js');
  // Ambiente do Marcelo: só o número 1 é da IA dele
  assert.deepEqual(aut.numerosDaIa(M), [1]);
  assert.deepEqual(aut.numerosDaIa(R), [2]);
  for (const origem of ['ia', 'followup', 'lembrete', 'disparo', 'alice']) {
    const r = amb.noAmbiente(M, () => aut.autorizarEnvioAutomatico({ numeroId: 2, origem }));
    assert.equal(r.ok, false, origem);
  }
  assert.equal(amb.noAmbiente(R, () => aut.autorizarEnvioAutomatico({ numeroId: 2, origem: 'ia' })).ok, true);
  // Rotina sem ambiente: vale como o principal, nunca libera o número de outra pessoa
  assert.equal(aut.autorizarEnvioAutomatico({ numeroId: 2, origem: 'ia', ambienteId: null }).ok, false);

  // enviar() barra logo na entrada (nem precisa de socket) e não grava nada
  const antes = db.get('SELECT count(*) n FROM wa_messages').n;
  await assert.rejects(
    amb.noAmbiente(M, () => envio.enviar(2, { jid: `${LEAD_TEL}@s.whatsapp.net` }, { texto: 'oi', automatico: true, origem: 'ia' }, null)),
    (err) => err.bloqueado === true
  );
  assert.equal(db.get('SELECT count(*) n FROM wa_messages').n, antes);
  const logs = await import('../src/logs.js');
  logs.ativarLogs();
  assert.throws(() => amb.noAmbiente(M, () => aut.exigirEnvioAutomatico({ numeroId: 2, origem: 'followup' })), (err) => err.bloqueado);
  logs.gravarPendentes();
  assert.ok(db.get("SELECT 1 ok FROM logs_sistema WHERE codigo = 'IA_ENVIO_BLOQUEADO'"), 'o bloqueio fica no log');

  // "Alice atende neste número" desligado: nem no próprio ambiente a IA envia
  db.run('UPDATE wa_instances SET ia_atende = 0 WHERE id = 2');
  assert.equal(amb.noAmbiente(R, () => aut.autorizarEnvioAutomatico({ numeroId: 2, origem: 'followup' })).ok, false);
  assert.equal(amb.noAmbiente(R, () => aut.autorizarEnvioAutomatico({ numeroId: 2, origem: 'disparo' })).ok, true);
  db.run('UPDATE wa_instances SET ia_atende = 1 WHERE id = 2');

  // Lead de outro ambiente: barrado mesmo pelo número certo
  const leadR = leadEm(R, { nome: 'Lead do Rodrigo', telefone: '5511955550099' });
  assert.equal(amb.noAmbiente(M, () => aut.autorizarEnvioAutomatico({ numeroId: 1, origem: 'ia', leadId: leadR })).ok, false);
});

test('ninguém abre dado de outro ambiente pelo id (404); ADM troca de ambiente e fica registrado', async () => {
  const leadR = leadEm(R, { nome: 'Cliente do Rodrigo', telefone: '5511955550002' });
  // Marcelo no ambiente dele: o lead do Rodrigo não existe
  assert.equal((await pedir(`/leads/${leadR}`)).status, 404);
  assert.equal((await pedir(`/leads/${leadR}`, { metodo: 'PATCH', corpo: { name: 'x' } })).status, 404);
  // Marcelo (ADM) abre o ambiente do Rodrigo
  const r = await pedir(`/leads/${leadR}`, { ambiente: R });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.ok(db.get("SELECT 1 ok FROM ambiente_auditoria WHERE user_id = 1 AND ambiente_id = ? AND acao = 'abriu_ambiente'", [R]));

  // Ana (funcionária) pede o ambiente do Rodrigo sem acesso: continua no dela
  assert.equal((await pedir(`/leads/${leadR}`, { usuario: 3, ambiente: R })).status, 404);
  const me = await pedir('/auth/me', { usuario: 3, ambiente: R });
  assert.equal(me.dados.ambiente.ativo.id, A);
  assert.equal(me.dados.user.cargo, 'funcionario');

  // ADM libera o kanban do Rodrigo para a Ana
  const lib = await pedir(`/ambientes/${R}/acessos/3`, { metodo: 'PUT', corpo: { permissoes: { kanban: true } } });
  assert.equal(lib.status, 200, JSON.stringify(lib.dados));
  assert.equal((await pedir(`/leads/${leadR}`, { usuario: 3, ambiente: R })).status, 200);
  const me2 = await pedir('/auth/me', { usuario: 3, ambiente: R });
  assert.equal(me2.dados.ambiente.ativo.id, R);
  assert.equal(me2.dados.user.permissoes.whatsapp, false); // só o que foi liberado
  assert.deepEqual(me2.dados.ambiente.lista.map((a) => a.id).sort(), [A, R].sort());

  // Números: cada ambiente vê só os seus
  const nM = await pedir('/whatsapp/numeros');
  assert.deepEqual(nM.dados.numeros.map((n) => n.id), [1]);
  const nR = await pedir('/whatsapp/numeros', { ambiente: R });
  assert.deepEqual(nR.dados.numeros.map((n) => n.id), [2]);
  // Conversa citando o número de outro ambiente: 404
  assert.equal((await pedir('/whatsapp/conversas?numero=2')).status, 404);
});

test('gerente: só cadastra funcionário, dá no máximo o que tem e ganha acesso ao ambiente de quem cadastrou', async () => {
  const proibido = await pedir('/users', { metodo: 'POST', usuario: 4, corpo: { name: 'X', email: 'x@t.com', senha: '12345678', cargo: 'adm' } });
  assert.equal(proibido.status, 403);
  const r = await pedir('/users', {
    metodo: 'POST', usuario: 4,
    corpo: { name: 'Bia', email: 'bia@t.com', senha: '12345678', cargo: 'funcionario', permissoes: { kanban: true, disparos: true, configurar: true } },
  });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const bia = r.dados.user;
  assert.equal(bia.cargo, 'funcionario');
  assert.equal(bia.permissoes_salvas.kanban, true);
  assert.equal(bia.permissoes_salvas.disparos, false); // a gerente não tem disparos
  assert.equal(bia.permissoes_salvas.configurar, false);
  // Ambiente novo da Bia, com as colunas do modelo
  const ambBia = amb.ambienteDoUsuario(bia.id);
  assert.ok(ambBia);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(db.get('SELECT count(*) n FROM stages WHERE ambiente_id = ?', [ambBia]).n > 0);
  // A gerente abre o ambiente da Bia
  const me = await pedir('/auth/me', { usuario: 4, ambiente: ambBia });
  assert.equal(me.dados.ambiente.ativo.id, ambBia);
  // Gerente não altera ADM
  assert.equal((await pedir('/users/2', { metodo: 'PATCH', usuario: 4, corpo: { name: 'Rod' } })).status, 403);
  // Funcionária não cadastra ninguém
  assert.equal((await pedir('/users', { metodo: 'POST', usuario: 3, corpo: { name: 'Y', email: 'y@t.com', senha: '12345678' } })).status, 403);
});

test('distribuição: rodízio alterna e continua de onde parou; "onde chamou" espera e depois usa a reserva', async () => {
  const dist = await import('../src/modules/ambientes/distribuicao.js');
  dist.salvarDistribuicao({ modo: 'rodizio', numero_id: 1 });
  const a = await dist.decidirDestino({ phone: '5511900000101' });
  const b = await dist.decidirDestino({ phone: '5511900000102' });
  assert.notEqual(a.numeroId, b.numeroId);
  assert.deepEqual([a.ambienteId, b.ambienteId].sort(), [M, R].sort());
  // "Reiniciar": a posição está no banco
  const ultimo = dist.lerDistribuicao().ultimo_rodizio;
  const c = await dist.decidirDestino({ phone: '5511900000103' });
  assert.notEqual(c.numeroId, ultimo);

  dist.salvarDistribuicao({ modo: 'onde_chamou', reserva: 'fixo', numero_id: 1, espera_min: 10 });
  // Chamou no número do Rodrigo → ambiente do Rodrigo
  db.run(`INSERT INTO wa_messages (instance_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES (2, '5511900000201@s.whatsapp.net', 'OC1', 0, 'texto', 'oi', ?)`, [new Date().toISOString()]);
  const d = await dist.decidirDestino({ phone: '5511900000201' });
  assert.equal(d.ambienteId, R);
  assert.equal(d.numeroId, 2);
  // Ainda não chamou: espera; passou a espera: reserva (fixo no número 1 → Marcelo)
  assert.equal((await dist.decidirDestino({ phone: '5511900000202' }, { esperouMs: 60000 })).esperar, true);
  const e = await dist.decidirDestino({ phone: '5511900000202' }, { esperouMs: 11 * 60000 });
  assert.equal(e.ambienteId, M);
  // Já é lead em algum ambiente: vai para esse lead
  const leadR = leadEm(R, { telefone: '5511900000203' });
  const f = await dist.decidirDestino({ phone: '5511900000203' });
  assert.equal(f.ambienteId, R);
  assert.equal(f.leadId, leadR);
});

test('mesmo contato em dois ambientes: selo só para quem acessa os dois; transferência leva o cartão e o histórico anterior', async () => {
  const tel = '5511955550300';
  const leadM = leadEm(M, { nome: 'Duplo', telefone: tel });
  const leadR = leadEm(R, { nome: 'Duplo', telefone: tel });
  const { mesmoContatoEmOutros, transferirLead, historicoAnterior } = await import('../src/modules/ambientes/transferencia.js');
  const marcelo = db.get('SELECT * FROM users WHERE id = 1');
  const ana = db.get('SELECT * FROM users WHERE id = 3');
  assert.deepEqual(mesmoContatoEmOutros(marcelo, leadM).map((x) => x.lead_id), [leadR]);
  db.run('DELETE FROM ambiente_acessos WHERE user_id = 3');
  amb.recarregarAmbientes();
  assert.deepEqual(mesmoContatoEmOutros(ana, leadR), []);

  // Lead do Marcelo conversou pelo número 1; transfere para o Rodrigo
  const outro = leadEm(M, { nome: 'Vai pro Rodrigo', telefone: '5511955550301' });
  db.run(`INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES
          (1, ?, '5511955550301@s.whatsapp.net', 'TR1', 0, 'texto', 'quero saber do tráfego', ?)`, [outro, new Date().toISOString()]);
  db.run("INSERT INTO ia_conversas (chave, lead_id, status, ambiente_id) VALUES (?, ?, 'ativa', ?)", [`l:${outro}`, outro, M]);
  const r = await amb.noAmbiente(M, () => transferirLead({ leadId: outro, destinoId: R, userId: 1 }));
  assert.equal(r.destino.id, R);
  const lead = db.get('SELECT ambiente_id, stage_id FROM leads WHERE id = ?', [outro]);
  assert.equal(lead.ambiente_id, R);
  assert.equal(db.get('SELECT ambiente_id FROM stages WHERE id = ?', [lead.stage_id]).ambiente_id, R);
  // A Alice da origem parou e a conversa dela ficou guardada com outra chave
  const conversa = db.get('SELECT chave, status FROM ia_conversas WHERE lead_id = ?', [outro]);
  assert.equal(conversa.status, 'pausada');
  assert.notEqual(conversa.chave, `l:${outro}`);
  assert.ok(db.get("SELECT 1 ok FROM lead_events WHERE lead_id = ? AND type = 'transferido'", [outro]));
  // No destino: some da origem, aparece no destino, com o histórico do número do Marcelo só para leitura
  assert.equal(amb.noAmbiente(M, () => db.get('SELECT count(*) n FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [outro]).n), 0);
  const hist = amb.noAmbiente(R, () => historicoAnterior(outro));
  assert.equal(hist.length, 1);
  assert.equal(hist[0].mensagens[0].texto, 'quero saber do tráfego');
});

test('Selene: a consulta livre ao banco só enxerga o ambiente dela e não passa por cima com "main."', async () => {
  const { consultar, validarConsulta } = await import('../src/modules/agente/consulta.js');
  const escopo = { id: R, principal: M, numeros: amb.numerosDoAmbiente(R), perfis: [] };
  const deR = db.get('SELECT count(*) n FROM leads WHERE ambiente_id = ?', [R]).n;
  const todos = db.get('SELECT count(*) n FROM leads').n;
  assert.ok(todos > deR);
  const r = await consultar('SELECT count(*) AS n FROM leads', { ambiente: escopo });
  assert.equal(r.linhas[0].n, deR);
  const n = await consultar('SELECT DISTINCT instance_id FROM wa_messages', { ambiente: escopo });
  assert.ok(n.linhas.every((x) => x.instance_id === 2));
  assert.throws(() => validarConsulta('SELECT * FROM main.leads'));
  assert.throws(() => validarConsulta('SELECT * FROM temp.leads'));
  assert.throws(() => validarConsulta('SELECT * FROM ambiente_acessos'));
});

test('chave da API: global por padrão; o ambiente pode usar a própria (o gasto sai da chave dele)', async () => {
  const cfg = await import('../src/modules/ia/config.js');
  const global = `sk-ant-api03-${'g'.repeat(40)}`;
  const propria = `sk-ant-api03-${'r'.repeat(40)}`;
  amb.noAmbiente(M, () => cfg.guardarChave(global, { escopo: 'global' }));
  assert.equal(amb.noAmbiente(M, () => cfg.chaveApi()), global);
  assert.equal(amb.noAmbiente(R, () => cfg.chaveApi()), global);
  amb.noAmbiente(R, () => cfg.guardarChave(propria, { escopo: 'propria' }));
  assert.equal(amb.noAmbiente(R, () => cfg.chaveApi()), propria);
  assert.equal(amb.noAmbiente(M, () => cfg.chaveApi()), global);
  amb.noAmbiente(R, () => cfg.definirModoChave('global'));
  assert.equal(amb.noAmbiente(R, () => cfg.chaveApi()), global);
});

test('Administração: dono do número troca e a Alice fica desligada até o novo dono ligar; desativar arquiva o ambiente', async () => {
  // Número 2 vai para a Ana: Alice desligada
  const r = await pedir('/ambientes/numeros/2', { metodo: 'PATCH', corpo: { ambiente_id: A } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const n = db.get('SELECT ambiente_id, ia_atende FROM wa_instances WHERE id = 2');
  assert.equal(n.ambiente_id, A);
  assert.equal(n.ia_atende, 0);
  // Funcionário não mexe na Administração
  assert.equal((await pedir('/ambientes/numeros/2', { metodo: 'PATCH', usuario: 3, corpo: { ia_atende: true } })).status, 403);
  // Volta para o Rodrigo e compartilha com o Marcelo (sem IA)
  assert.equal((await pedir('/ambientes/numeros/2', { metodo: 'PATCH', corpo: { ambiente_id: R, ia_atende: true } })).status, 200);
  assert.equal((await pedir('/ambientes/numeros/2/acessos', { metodo: 'PUT', corpo: { ambientes: [M] } })).status, 200);
  const nM = await pedir('/whatsapp/numeros');
  assert.deepEqual(nM.dados.numeros.map((x) => x.id), [1, 2]);
  assert.equal(nM.dados.numeros.find((x) => x.id === 2).dono, false);
  // Compartilhado não dá IA: a Alice do Marcelo continua sem poder usar o número 2
  const aut = await import('../src/modules/whatsapp/autorizacao.js');
  assert.equal(amb.noAmbiente(M, () => aut.autorizarEnvioAutomatico({ numeroId: 2, origem: 'ia' })).ok, false);
  // E o Marcelo não liga/desliga o número do Rodrigo pelo ambiente dele (só no ambiente dono)
  db.run("UPDATE users SET role = 'member', cargo = 'gerente', permissoes = '{\"configurar\":true,\"whatsapp\":true}' WHERE id = 4");
  db.run('INSERT OR REPLACE INTO ambiente_acessos (ambiente_id, user_id, permissoes) VALUES (?, 4, ?)', [M, '{"configurar":true,"whatsapp":true}']);
  amb.recarregarAmbientes();
  assert.equal((await pedir('/whatsapp/numeros/2', { metodo: 'PATCH', usuario: 4, ambiente: M, corpo: { ia_atende: false } })).status, 403);

  // Desativar a Ana: o ambiente dela é arquivado, a Alice para nos números dela, os leads em aberto vão para o Marcelo
  db.run('UPDATE wa_instances SET ambiente_id = ?, ia_atende = 1 WHERE id = 1', [M]);
  const leadAna = leadEm(A, { nome: 'Lead da Ana', telefone: '5511955550400' });
  const d = await pedir('/users/3', { metodo: 'PATCH', corpo: { active: false, transferir_leads_para: M } });
  assert.equal(d.status, 200, JSON.stringify(d.dados));
  assert.equal(d.dados.arquivo.transferidos, 1);
  assert.ok(amb.dadosDoAmbiente(A).arquivado_em);
  assert.equal(db.get('SELECT ambiente_id FROM leads WHERE id = ?', [leadAna]).ambiente_id, M);
  assert.ok(db.get("SELECT 1 ok FROM ambiente_auditoria WHERE acao = 'ambiente_arquivado' AND ambiente_id = ?", [A]));
});
