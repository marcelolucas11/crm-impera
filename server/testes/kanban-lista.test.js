// 0.46.0: busca sem acento, Fechado/Perdido antigos e contadores do topo do kanban.
import { prepararBanco, limparBanco } from './ajuda.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

let db; let servidor; let base; let etapas;

before(async () => {
  db = await prepararBanco();
  db.run("INSERT INTO users (id, name, email, password_hash, role, cargo, permissoes) VALUES (1, 'Dono', 'dono@exemplo.com', 'x', 'admin', 'adm', '{}')");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: 1 }; next(); });
  for (const nome of ['stages', 'leads']) (await import(`../src/modules/${nome}/index.js`)).default.register(app);
  servidor = app.listen(0, '127.0.0.1');
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});
after(() => servidor?.close());
beforeEach(async () => {
  await limparBanco();
  etapas = Object.fromEntries(db.all('SELECT id, kind FROM stages ORDER BY position').reverse().map((s) => [s.kind, s.id]));
});

const pedir = async (caminho) => (await fetch(base + caminho)).json();
const nomes = (d) => d.leads.map((l) => l.name).sort();
function lead(nome, { tipo = 'open', diasNaEtapa = 0, email = null, formulario = null } = {}) {
  const t = new Date(Date.now() - diasNaEtapa * 86400000).toISOString();
  return Number(db.run('INSERT INTO leads (name, email, stage_id, stage_changed_at, extra) VALUES (?, ?, ?, ?, ?)',
    [nome, email, etapas[tipo], t, JSON.stringify({ formulario })]).lastInsertRowid);
}

test('busca acha com ou sem acento e maiúscula, dos dois lados', async () => {
  lead('Josué Andrade');
  lead('JOSUE Lima');
  lead('Outra Pessoa', { formulario: 'Formulário de Sorteios' });
  lead('Conceição', { email: 'CONTATO@exemplo.com' });
  for (const q of ['josue', 'Josué', 'JOSUÉ', 'JoSuE']) assert.deepEqual(nomes(await pedir(`/leads?q=${encodeURIComponent(q)}`)), ['JOSUE Lima', 'Josué Andrade'], q);
  assert.deepEqual(nomes(await pedir('/leads?q=conceicao')), ['Conceição']);
  assert.deepEqual(nomes(await pedir('/leads?q=contato%40')), ['Conceição']);
  assert.deepEqual(nomes(await pedir('/leads?q=formulario%20de')), ['Outra Pessoa']);
  assert.deepEqual(nomes(await pedir('/leads?q=%25')), []); // % é um caractere comum, não "qualquer coisa"
});

test('Fechado e Perdido: a lista traz os últimos 30 dias e o total de cada coluna; "antigos" traz só a coluna pedida', async () => {
  lead('Aberto antigo', { diasNaEtapa: 90 });
  lead('Ganho novo', { tipo: 'won', diasNaEtapa: 3 });
  lead('Ganho antigo', { tipo: 'won', diasNaEtapa: 45 });
  lead('Perdido antigo', { tipo: 'lost', diasNaEtapa: 45 });
  const d = await pedir('/leads');
  assert.deepEqual(nomes(d), ['Aberto antigo', 'Ganho novo']);
  assert.equal(d.totais[etapas.won], 2);
  assert.equal(d.totais[etapas.lost], 1);
  assert.equal(d.totais[etapas.open], undefined);

  assert.deepEqual(nomes(await pedir(`/leads?antigos=${etapas.won}`)), ['Aberto antigo', 'Ganho antigo', 'Ganho novo']);
  assert.equal((await pedir(`/leads?antigos=${etapas.won},${etapas.lost}`)).leads.length, 4);
  assert.equal((await pedir('/leads?antigos=abc,-1')).leads.length, 2);
});

test('contadores do topo: Fechado e Perdido ficam de fora, e o filtro mostra o mesmo número do botão', async () => {
  const { SITUACOES, naSituacao, contarSituacoes } = await import('../../web/src/situacoes.js');
  const base1 = { stage_kind: 'open', followup_overdue: 0, waiting_since: null, closing_since: null, first_contact_at: '2026-12-01T10:00:00Z', sem_resposta: false, ia_aguardando: null, aguardando_lead_desde: null };
  const cheio = { followup_overdue: 1, waiting_since: 'x', closing_since: 'x', first_contact_at: null, sem_resposta: true, ia_aguardando: 1, aguardando_lead_desde: 'x' };
  const lista = [{ ...base1 }, { ...base1, ...cheio }, { ...base1, ...cheio, stage_kind: 'won' }, { ...base1, ...cheio, stage_kind: 'lost' }];
  const n = contarSituacoes(lista);
  for (const s of Object.keys(SITUACOES)) {
    assert.equal(n[s], 1, s);
    assert.equal(lista.filter((l) => naSituacao(l, s)).length, n[s], s);
  }
});
