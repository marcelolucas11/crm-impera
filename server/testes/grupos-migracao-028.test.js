// Migração 028: o kanban de grupos que existia (de todos) vira uma cópia para cada usuário, sem apagar nada.
import { PASTA, MIGRACOES } from './ajuda.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('028: cada usuário recebe uma cópia do kanban de grupos de antes (colunas, posições, ocultos e tags)', async () => {
  const db = await import('../src/db.js');
  const { aplicarMigracoes } = await import('../src/migrar.js');
  db.abrirBanco();
  const silencio = (fn) => { const log = console.log; console.log = () => {}; try { fn(); } finally { console.log = log; } };

  // Banco como estava na 0.41 (migrações até a 027)
  const ate027 = path.join(PASTA, 'migracoes-ate-027');
  fs.mkdirSync(ate027, { recursive: true });
  for (const f of fs.readdirSync(MIGRACOES)) if (/^\d+_.+\.sql$/.test(f) && Number(f.slice(0, 3)) <= 27) fs.copyFileSync(path.join(MIGRACOES, f), path.join(ate027, f));
  silencio(() => aplicarMigracoes(ate027));

  const G1 = '120363000000000001@g.us';
  const G2 = '120363000000000002@g.us';
  db.run("INSERT INTO users (id, name, email, password_hash, role) VALUES (1, 'Marcelo', 'm@t.com', 'x', 'admin'), (2, 'Rodrigo', 'r@t.com', 'x', 'member')");
  db.run("INSERT INTO wa_grupo_colunas (id, nome, cor, posicao) VALUES (10, 'Ativos', '#4fbf73', 0), (11, 'Pausados', '#e5634b', 1)");
  db.run('INSERT INTO wa_grupo_cards (jid, coluna_id, posicao, oculto) VALUES (?, 11, 0, 0), (?, NULL, 0, 1)', [G1, G2]);
  db.run("INSERT INTO wa_grupo_tags (id, nome, cor) VALUES (20, 'VIP', '#d7b870')");
  db.run('INSERT INTO wa_grupo_card_tags (jid, tag_id) VALUES (?, 20)', [G1]);
  db.run("INSERT INTO wa_grupo_comentarios (jid, user_id, texto) VALUES (?, 1, 'Relatório toda segunda')", [G1]);

  silencio(() => aplicarMigracoes(MIGRACOES));

  const grupos = await import('../src/modules/grupos/index.js');
  for (const uid of [1, 2]) {
    const k = grupos.montarKanban(uid);
    assert.deepEqual(k.colunas.map((c) => [c.nome, c.cor, c.posicao]), [['Ativos', '#4fbf73', 0], ['Pausados', '#e5634b', 1]]);
    const pausados = k.colunas[1].id;
    const g1 = k.cards.find((c) => c.jid === G1);
    const g2 = k.cards.find((c) => c.jid === G2);
    assert.equal(g1.coluna_id, pausados);
    assert.deepEqual(g1.tags.map((id) => k.tags.find((t) => t.id === id).nome), ['VIP']);
    assert.equal(g1.comentarios, 1); // comentários continuam da equipe
    assert.equal(g2.oculto, true);
  }
  // As cópias são independentes: as colunas de um não são as do outro
  const c1 = db.all('SELECT id FROM wa_gk_colunas WHERE user_id = 1').map((r) => r.id);
  const c2 = db.all('SELECT id FROM wa_gk_colunas WHERE user_id = 2').map((r) => r.id);
  assert.equal(c1.filter((id) => c2.includes(id)).length, 0);
  grupos.excluirColuna(1, c1[1]);
  assert.equal(grupos.montarKanban(2).cards.find((c) => c.jid === G1).coluna_id, c2[1]);
  // Nada do kanban antigo foi apagado
  assert.equal(db.get('SELECT count(*) n FROM wa_grupo_colunas').n, 2);
  assert.equal(db.get('SELECT count(*) n FROM wa_grupo_cards').n, 2);
  assert.equal(db.get('SELECT count(*) n FROM wa_grupo_card_tags').n, 1);
});
