// Varredura "F12": chama TODAS as rotas /api do CRM por fora da tela, como alguém com o F12 aberto (ou um programa) faria.
// A lista sai dos próprios módulos: rota nova que nascer aberta quebra este teste, e quem criou precisa fechá-la ou dizer aqui
// por que ela pode ficar aberta.
import './ajuda.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subirCrm, SENHA } from './crm-de-teste.js';
import { listarRotas } from './rotas-do-crm.js';
import { PERMISSOES } from '../src/modules/auth/permissoes.js';

// Sem login: só o que serve para entrar ou recuperar a senha
const PUBLICAS = new Set([
  'POST /api/auth/login', 'POST /api/auth/login/2fa', 'POST /api/auth/logout', 'GET /api/auth/andamento',
  'POST /api/auth/esqueci', 'POST /api/auth/esqueci/codigo', 'POST /api/auth/esqueci/senha',
]);
// Logado, mas sem NENHUMA permissão: só a própria conta e o que a moldura da tela usa. Nada aqui pode trazer nome, telefone
// ou conversa de lead (o teste procura por eles na resposta).
const SEM_PERMISSAO = new Set([
  'GET /api/auth/me', 'POST /api/auth/senha', 'GET /api/auth/2fa', 'POST /api/auth/2fa/iniciar', 'POST /api/auth/2fa/ativar',
  'POST /api/auth/2fa/reserva', 'POST /api/auth/2fa/desligar', // a própria conta
  'GET /api/users', 'GET /api/users/:id/foto', // nome e foto dos colegas (cartões)
  'PUT /api/users/:id/foto', 'DELETE /api/users/:id/foto', // a própria foto
  'GET /api/ambientes', 'GET /api/ambientes/destinos', 'GET /api/ambientes/modelo', // nomes dos ambientes
  'GET /api/stages', 'GET /api/followup/resumo', 'GET /api/eventos', 'POST /api/logs/navegador', // moldura: colunas, contadores, avisos
  'GET /api/whatsapp/numeros', 'GET /api/whatsapp/numeros/:id/historico', 'GET /api/whatsapp/qr', // números da empresa
  'POST /api/whatsapp/fotos/consultar', 'GET /api/whatsapp/fotos/:chave', // foto de um contato que a pessoa já conhece
  'GET /api/notificacoes/chave', 'POST /api/notificacoes/inscrever', 'POST /api/notificacoes/cancelar', // os próprios aparelhos
  'GET /api/notificacoes/aparelhos', 'DELETE /api/notificacoes/aparelhos/:id', 'GET /api/notificacoes/leads-agendados',
  'GET /api/notificacoes/lembretes', 'GET /api/notificacoes/ambientes',
]);

let crm;
let rotas;
let zeroId;
const nomeDa = (r) => `${r.metodo} ${r.caminho}`;
const corpo = { origem_id: 1, perfil_id: 1, lead_id: 1, senha: 'x', codigo: '000000' };

before(async () => {
  rotas = await listarRotas();
  // E-mail "configurado" numa porta fechada: basta para abrir um pedido de recuperação (nada é enviado)
  crm = await subirCrm({ extra: { EMAIL_HOST: 'localhost', EMAIL_PORTA: '1', EMAIL_USUARIO: 'a@b.com', EMAIL_SENHA: 'x' } });
  crm.cli('criar-usuario', '--nome', 'Sem Permissao', '--email', 'zero@teste.com', '--senha', SENHA);
  zeroId = crm.comBanco((db) => db.prepare("SELECT id FROM users WHERE email = 'zero@teste.com'").get().id);
  const nav = crm.navegador();
  await nav.entrar('zero@teste.com');
  await nav.get('/auth/me'); // cria o ambiente da pessoa (as colunas do kanban entram logo depois, em segundo plano)
  const temColunas = () => crm.comBanco((db) => db.prepare('SELECT 1 FROM stages s JOIN ambientes a ON a.id = s.ambiente_id WHERE a.user_id = ?').get(zeroId));
  for (let i = 0; i < 100 && !temColunas(); i++) await new Promise((r) => setTimeout(r, 50));
  // Dados de verdade, com id 1, no ambiente da própria pessoa: assim a rota é barrada pela permissão, e não porque "não existe"
  crm.comBanco((db) => {
    db.prepare('UPDATE users SET permissoes = ? WHERE id = ?').run(JSON.stringify(Object.fromEntries(PERMISSOES.map((p) => [p.chave, false]))), zeroId);
    const amb = db.prepare('SELECT id FROM ambientes WHERE user_id = ?').get(zeroId).id;
    const etapa = db.prepare('SELECT id FROM stages WHERE ambiente_id = ? ORDER BY position LIMIT 1').get(amb).id;
    db.prepare("INSERT INTO leads (id, name, phone, stage_id, ambiente_id, created_at) VALUES (1, 'LeadSecreto', '5511977770000', ?, ?, '2026-01-01T00:00:00.000Z')").run(etapa, amb);
    db.prepare("INSERT INTO wa_instances (id, name, ambiente_id) VALUES (1, 'Numero', ?)").run(amb);
    db.prepare("INSERT INTO wa_messages (id, lead_id, instance_id, chat_jid, wa_id, from_me, body, timestamp) VALUES (1, 1, 1, '5511977770000@s.whatsapp.net', 'M1', 0, 'TextoSecreto', '2026-01-01T00:00:00.000Z')").run();
    db.prepare("INSERT INTO calendly_events (uri, lead_id, ambiente_id, status, start_time, invitee_name) VALUES ('uri-1', 1, ?, 'active', '2027-01-01T00:00:00.000Z', 'LeadSecreto')").run(amb);
    db.prepare("INSERT INTO ig_perfis (id, ig_id, username, ambiente_id) VALUES (1, 'ig1', 'perfil', ?)").run(amb);
    db.prepare("INSERT INTO ig_conversas (id, perfil_id, igsid, lead_id, ultima_previa) VALUES (1, 1, 'p1', 1, 'TextoSecreto')").run();
    db.prepare("INSERT INTO ig_mensagens (id, conversa_id, mid, texto, timestamp) VALUES (1, 1, 'mid1', 'TextoSecreto', '2026-01-01T00:00:00.000Z')").run();
    db.prepare('INSERT INTO ig_ia_sugestoes (id, conversa_id) VALUES (1, 1)').run();
    db.prepare("INSERT INTO ig_posts (id, perfil_id) VALUES ('1', 1)").run();
    db.prepare("INSERT INTO ig_comentarios (id, perfil_id) VALUES ('1', 1)").run();
  });
});
after(() => crm?.desligar());

const chamar = (nav, r, id = 1) => nav.pedir(r.metodo, r.caminho.replace('/api', '').replace(/:\w+/g, String(id)), corpo);

test('a varredura enxerga as rotas do CRM', () => {
  assert.ok(rotas.length > 350, `só achei ${rotas.length}`);
  const nomes = new Set(rotas.map(nomeDa));
  for (const r of [...PUBLICAS, ...SEM_PERMISSAO]) assert.ok(nomes.has(r), `${r} não existe mais: tire da lista`);
});

test('sem login, com cookie inventado ou no meio da recuperação de senha: todas respondem 401', async () => {
  const recuperando = crm.navegador();
  assert.equal((await recuperando.post('/auth/esqueci', { email: 'admin@teste.com' })).status, 200);
  assert.ok(recuperando.cookie());
  const cookies = { 'sem cookie': '', 'cookie inventado': 'crm.sid=s%3Ainventado.AAAA', 'recuperando a senha': recuperando.cookie() };
  for (const [caso, cookie] of Object.entries(cookies)) {
    const abertas = [];
    for (const r of rotas) {
      if (PUBLICAS.has(nomeDa(r))) continue;
      const nav = crm.navegador();
      nav.usarCookie(cookie);
      const { status } = await chamar(nav, r);
      if (status !== 401) abertas.push(`${nomeDa(r)} → ${status}`);
    }
    assert.deepEqual(abertas, [], caso);
  }
});

test('senha certa, mas sem o segundo fator: todas respondem 401', async () => {
  crm.cli('criar-usuario', '--admin', '--nome', 'Dois', '--email', 'dois@teste.com', '--senha', SENHA);
  crm.comBanco((db) => db.prepare("INSERT INTO login_2fa (user_id, segredo, ativo_em) SELECT id, 'x', '2026' FROM users WHERE email = 'dois@teste.com'").run());
  const nav = crm.navegador();
  assert.deepEqual((await nav.entrar('dois@teste.com')).d, { dois_fatores: true });
  const abertas = [];
  for (const r of rotas) {
    if (PUBLICAS.has(nomeDa(r))) continue;
    const { status } = await chamar(nav, r);
    if (status !== 401) abertas.push(`${nomeDa(r)} → ${status}`);
  }
  assert.deepEqual(abertas, []);
});

test('funcionário sem permissão: o servidor recusa tudo que a tela esconde, e nenhum dado de lead escapa', async () => {
  const nav = crm.navegador();
  await nav.entrar('zero@teste.com');
  const abertas = [];
  const vazou = [];
  for (const r of rotas) {
    if (PUBLICAS.has(nomeDa(r))) continue;
    const { status, texto } = await chamar(nav, r);
    if (status !== 403 && !SEM_PERMISSAO.has(nomeDa(r))) abertas.push(`${nomeDa(r)} → ${status} ${texto.slice(0, 80)}`);
    if (/LeadSecreto|TextoSecreto|977770000/.test(texto)) vazou.push(nomeDa(r));
    if (/admin@teste\.com/.test(texto)) vazou.push(`${nomeDa(r)} (e-mail do administrador)`);
  }
  assert.deepEqual(abertas, []);
  assert.deepEqual(vazou, []);
});

test('com a permissão de uma tela de leads, a leitura volta a funcionar como antes', async () => {
  crm.comBanco((db) => db.prepare('UPDATE users SET permissoes = ? WHERE id = ?').run(JSON.stringify({ ...Object.fromEntries(PERMISSOES.map((p) => [p.chave, false])), kanban: true }), zeroId));
  const nav = crm.navegador();
  await nav.entrar('zero@teste.com');
  for (const c of ['/leads', '/leads/1', '/reunioes?depois=365', '/notificacoes/leads-agendados', '/followup/resumo']) {
    const r = await nav.get(c);
    assert.equal(r.status, 200, c);
    assert.match(r.texto, /LeadSecreto/, c);
  }
});

test('F12: mandar outro cargo, outro ambiente ou outro usuário no pedido não muda nada', async () => {
  const nav = crm.navegador();
  await nav.entrar('zero@teste.com');
  assert.equal((await nav.pedir('PATCH', `/users/${zeroId}`, { role: 'admin', cargo: 'adm' })).status, 403);
  assert.equal((await nav.post('/users', { name: 'X', email: 'x@teste.com', senha: 'senha-forte-123', cargo: 'adm' })).status, 403);
  const me = await nav.pedir('GET', '/auth/me?amb=1', undefined, { 'x-ambiente': '1' });
  assert.equal(me.d.user.cargo, 'funcionario');
  assert.notEqual(me.d.ambiente.ativo.id, 1, 'continua no próprio ambiente');
});
