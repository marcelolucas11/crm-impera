// Kanban de grupos: todo grupo aparece em "Novos grupos", colunas, mover com ordem, ocultar, tags e comentários.
// Colunas, tags, posições e ocultos são de cada usuário (0.42.0); comentários são da equipe.
import { prepararBanco, limparBanco, mensagem } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

await prepararBanco();
const { run, all, exec } = await import('../src/db.js');
const grupos = await import('../src/modules/grupos/index.js');

const G1 = '120363000000000001@g.us';
const G2 = '120363000000000002@g.us';
const G3 = '120363000000000003@g.us';

async function preparar() {
  exec(`DELETE FROM wa_grupo_anexos; DELETE FROM wa_grupo_comentarios; DELETE FROM wa_gk_card_tags; DELETE FROM wa_gk_tags; DELETE FROM wa_gk_cards;
        DELETE FROM wa_gk_colunas;`);
  await limparBanco();
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Marcelo', 'm@t.com', 'x', 'admin')");
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role, permissoes) VALUES (2, 'Ana', 'a@t.com', 'x', 'member', '{}')");
  run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role, permissoes) VALUES (3, 'Sem Zap', 's@t.com', 'x', 'member', '{\"whatsapp\":false}')");
  const agora = Date.now();
  const msg = (jid, minutos, texto, extra = {}) => {
    const m = mensagem({ jid, texto, participante: '5511911112222@s.whatsapp.net' });
    run(`INSERT INTO wa_messages (chat_jid, wa_id, from_me, type, body, timestamp, participant_jid, participant_name)
         VALUES (?, ?, 0, 'texto', ?, ?, ?, ?)`, [jid, m.key.id, texto, new Date(agora - minutos * 60000).toISOString(), m.key.participant, extra.autor || 'Cliente']);
  };
  run("INSERT INTO wa_chats (jid, name, is_group) VALUES (?, 'Cliente Jaqueira', 1), (?, 'Cliente VF Prêmios', 1), (?, 'Família', 1)", [G1, G2, G3]);
  msg(G1, 30, 'bom dia, como estão os anúncios?');
  msg(G2, 5, 'pode subir o criativo novo');
  // G3 sem mensagens: aparece mesmo assim
}

test('todo grupo aparece em "Novos grupos", o mais recente primeiro, com prévia e não lidas', async () => {
  await preparar();
  const k = grupos.montarKanban(1);
  assert.deepEqual(k.colunas, []);
  assert.deepEqual(k.cards.map((c) => c.jid), [G2, G1, G3]);
  const g2 = k.cards[0];
  assert.equal(g2.nome, 'Cliente VF Prêmios');
  assert.equal(g2.coluna_id, null);
  assert.equal(g2.chave, `g:${G2}`);
  assert.equal(g2.nao_lidas, 1);
  assert.equal(g2.ultima.texto, 'pode subir o criativo novo');
  assert.equal(g2.ultima.autor, 'Cliente');
});

test('colunas: criar, mover grupos com ordem, excluir coluna devolve os grupos para "Novos grupos"', async () => {
  await preparar();
  const ativos = grupos.criarColuna(1, 'Clientes ativos', '#4FBF73');
  const pausados = grupos.criarColuna(1, 'Pausados', 'cor-invalida');
  let k = grupos.montarKanban(1);
  assert.deepEqual(k.colunas.map((c) => [c.nome, c.cor]), [['Clientes ativos', '#4fbf73'], ['Pausados', '#d7b870']]);

  grupos.moverGrupo(1, G1, ativos);
  grupos.moverGrupo(1, G2, ativos);
  grupos.moverGrupo(1, G3, ativos, G1); // antes do G1
  k = grupos.montarKanban(1);
  assert.deepEqual(k.cards.filter((c) => c.coluna_id === ativos).map((c) => c.jid), [G3, G1, G2]);

  grupos.moverGrupo(1, G2, pausados);
  grupos.moverGrupo(1, G2, null); // volta para Novos grupos
  k = grupos.montarKanban(1);
  assert.equal(k.cards.find((c) => c.jid === G2).coluna_id, null);

  assert.throws(() => grupos.moverGrupo(1, G1, 9999), /Coluna não encontrada/);
  assert.throws(() => grupos.criarColuna(1, '  '), /Escreva o nome/);
});

test('tags: criar com cor, não repetir nome, pôr e tirar dos cartões; apagar a tag tira dos cartões', async () => {
  await preparar();
  const vip = grupos.criarTag(1, 'VIP', '#e5634b');
  const novo = grupos.criarTag(1, 'Contrato novo', '#3987e5');
  assert.throws(() => grupos.criarTag(1, 'vip', '#000000'), /já tem uma tag/);
  grupos.definirTags(1, G1, [vip, novo, vip, 999]);
  let card = grupos.montarKanban(1).cards.find((c) => c.jid === G1);
  assert.deepEqual(card.tags.sort(), [vip, novo].sort());
  grupos.apagarTag(1, vip);
  card = grupos.montarKanban(1).cards.find((c) => c.jid === G1);
  assert.deepEqual(card.tags, [novo]);
});

test('cada usuário tem o seu setup: colunas, tags, posições e ocultos não aparecem para outra pessoa', async () => {
  await preparar();
  // Marcelo organiza do jeito dele
  const ativos = grupos.criarColuna(1, 'Clientes ativos', '#4fbf73');
  const vip = grupos.criarTag(1, 'VIP', '#e5634b');
  grupos.moverGrupo(1, G1, ativos);
  grupos.definirTags(1, G1, [vip]);
  grupos.ocultarGrupo(1, G3, true);

  // Ana vê tudo em "Novos grupos", sem colunas nem tags do Marcelo, e pode criar as dela (até com o mesmo nome)
  let ana = grupos.montarKanban(2);
  assert.deepEqual(ana.colunas, []);
  assert.deepEqual(ana.tags, []);
  assert.ok(ana.cards.every((c) => c.coluna_id === null && !c.oculto && !c.tags.length));
  const onboarding = grupos.criarColuna(2, 'Onboarding', '#7fb2ff');
  const vipAna = grupos.criarTag(2, 'VIP', '#3987e5');
  grupos.moverGrupo(2, G2, onboarding);
  grupos.definirTags(2, G2, [vipAna, vip]); // a tag do Marcelo é ignorada
  ana = grupos.montarKanban(2);
  assert.deepEqual(ana.colunas.map((c) => c.nome), ['Onboarding']);
  assert.deepEqual(ana.cards.find((c) => c.jid === G2).tags, [vipAna]);

  // A Ana não mexe no que é do Marcelo
  assert.throws(() => grupos.moverGrupo(2, G1, ativos), /Coluna não encontrada/);
  assert.throws(() => grupos.editarColuna(2, ativos, { nome: 'Meu' }), /Coluna não encontrada/);
  assert.throws(() => grupos.excluirColuna(2, ativos), /Coluna não encontrada/);
  assert.throws(() => grupos.editarTag(2, vip, { cor: '#000000' }), /Tag não encontrada/);
  grupos.apagarTag(2, vip); // não é dela: nada acontece
  grupos.ordenarColunas(2, [ativos]);

  // O kanban do Marcelo continua igual
  const marcelo = grupos.montarKanban(1);
  assert.deepEqual(marcelo.colunas.map((c) => c.nome), ['Clientes ativos']);
  assert.deepEqual(marcelo.tags.map((x) => [x.nome, x.cor]), [['VIP', '#e5634b']]);
  assert.equal(marcelo.cards.find((c) => c.jid === G1).coluna_id, ativos);
  assert.deepEqual(marcelo.cards.find((c) => c.jid === G1).tags, [vip]);
  assert.equal(marcelo.cards.find((c) => c.jid === G2).coluna_id, null);
  assert.equal(marcelo.cards.find((c) => c.jid === G3).oculto, true);
  assert.throws(() => grupos.montarKanban(null), /login/);
});

test('não lidas por WhatsApp: num grupo com os dois números a mensagem não conta em dobro', async () => {
  await preparar();
  run("INSERT OR IGNORE INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'RODRIGO')");
  const quando = new Date().toISOString();
  // Cliente escreve no G1: cada número guarda a sua cópia; o número 1 já respondeu (leu), o 2 não
  run(`INSERT INTO wa_messages (instance_id, chat_jid, wa_id, from_me, type, body, timestamp, read_at) VALUES
       (1, ?, 'DUP1', 0, 'texto', 'tem novidade?', ?, ?), (2, ?, 'DUP1', 0, 'texto', 'tem novidade?', ?, NULL)`, [G1, quando, quando, G1, quando]);
  const card = grupos.montarKanban(1).cards.find((c) => c.jid === G1);
  assert.equal(card.numeros[1].nao_lidas, 0);
  assert.equal(card.numeros[2].nao_lidas, 1);
  assert.equal(card.nao_lidas, 1); // a maior entre os números, nunca a soma das cópias
  assert.equal(card.ultima_em, quando);
});

// Marcelo e Ana, cada um no seu ambiente, com o próprio WhatsApp dentro dos três grupos
async function numerosNosGrupos() {
  const amb = await import('../src/ambiente.js');
  const { prepararAmbientes } = await import('../src/modules/ambientes/preparar.js');
  const { registrarGrupo } = await import('../src/modules/whatsapp/gruposDoNumero.js');
  run("INSERT OR IGNORE INTO wa_instances (id, name) VALUES (1, 'MARCELO ZAP'), (2, 'ANA')");
  prepararAmbientes();
  amb.recarregarAmbientes();
  run('UPDATE wa_instances SET ambiente_id = ? WHERE id = 2', [amb.ambienteDoUsuario(2)]);
  amb.recarregarAmbientes();
  for (const numero of [1, 2]) for (const jid of [G1, G2, G3]) registrarGrupo(numero, jid);
}

async function comServidor(fn) {
  await numerosNosGrupos();
  const app = express();
  app.use(express.json());
  let usuario = 1;
  app.use((req, _res, next) => { req.session = { userId: usuario }; next(); });
  grupos.default.register(app);
  const servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  const base = `http://127.0.0.1:${servidor.address().port}/api/grupos`;
  const pedir = async (caminho, metodo = 'GET', corpo) => {
    const r = await fetch(`${base}${caminho}`, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    return { status: r.status, dados: await r.json() };
  };
  try { await fn(pedir, (u) => { usuario = u; }, base); } finally { servidor.close(); }
}

test('rotas: comentários que todos veem (só o autor ou admin edita), ocultar grupo, permissão do WhatsApp', async () => {
  await preparar();
  await comServidor(async (pedir, comoUsuario) => {
    const col = await pedir('/colunas', 'POST', { nome: 'Onboarding', cor: '#7fb2ff' });
    assert.equal(col.status, 201);
    assert.equal((await pedir(`/cards/${G1}/mover`, 'PUT', { coluna_id: col.dados.id })).status, 200);

    comoUsuario(2);
    const c1 = await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: 'Cliente pediu relatório toda segunda.' });
    assert.equal(c1.status, 201);
    assert.equal(c1.dados.comentarios[0].autor, 'Ana');

    comoUsuario(1);
    const k = (await pedir('/')).dados;
    const card = k.cards.find((c) => c.jid === G1);
    assert.equal(card.coluna_id, col.dados.id);
    assert.equal(card.comentarios, 1);
    assert.equal(card.ultimo_comentario.autor, 'Ana');
    // Admin pode editar o comentário de outra pessoa
    assert.equal((await pedir(`/comentarios/${c1.dados.id}`, 'PATCH', { texto: 'Relatório toda segunda às 10h.' })).status, 200);
    const c2 = await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: 'Combinado.' });

    // Membro não mexe no comentário de outra pessoa
    comoUsuario(2);
    assert.equal((await pedir(`/comentarios/${c2.dados.id}`, 'DELETE')).status, 403);
    const lista = (await pedir(`/cards/${G1}/comentarios`)).dados.comentarios;
    assert.deepEqual(lista.map((c) => c.texto), ['Relatório toda segunda às 10h.', 'Combinado.']);
    assert.ok(lista[0].editado_em);

    // Ocultar grupo que não é de cliente (só no kanban de quem ocultou)
    assert.equal((await pedir(`/cards/${G3}`, 'PATCH', { oculto: true })).status, 200);
    assert.equal((await pedir('/')).dados.cards.find((c) => c.jid === G3).oculto, true);
    // A coluna do Marcelo não existe para a Ana
    assert.equal((await pedir(`/colunas/${col.dados.id}`, 'PATCH', { nome: 'Da Ana' })).status, 404);
    assert.equal((await pedir(`/cards/${G1}/mover`, 'PUT', { coluna_id: col.dados.id })).status, 404);
    comoUsuario(1);
    assert.equal((await pedir('/')).dados.cards.find((c) => c.jid === G3).oculto, false);

    // Excluir a coluna: o grupo volta para Novos grupos com tudo (comentários e tags)
    assert.equal((await pedir(`/colunas/${col.dados.id}`, 'DELETE')).status, 200);
    const depois = (await pedir('/')).dados.cards.find((c) => c.jid === G1);
    assert.equal(depois.coluna_id, null);
    assert.equal(depois.comentarios, 2);

    // Grupo inválido e quem não tem o WhatsApp liberado
    assert.equal((await pedir('/cards/5511999999999@s.whatsapp.net/comentarios')).status, 400);
    comoUsuario(3);
    assert.equal((await pedir('/')).status, 403);
  });
});

test('arquivos nos comentários: anexar, baixar com o nome original, permissões e apagar do disco', async () => {
  await preparar();
  const { config } = await import('../src/config.js');
  const fs = await import('node:fs');
  const path = await import('node:path');
  await comServidor(async (pedir, comoUsuario, base) => {
    const subir = async (nome, mime, conteudo) => {
      const r = await fetch(`${base}/anexos?${new URLSearchParams({ nome, mime })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: conteudo });
      return { status: r.status, dados: await r.json() };
    };
    const noDisco = (id) => path.join(config.filesDir, all('SELECT caminho FROM wa_grupo_anexos WHERE id = ?', [id])[0].caminho);

    comoUsuario(2);
    const txt = await subir('../../Relatório ação.txt', 'text/plain', 'olá equipe');
    assert.equal(txt.status, 201);
    assert.equal(txt.dados.anexo.nome, 'Relatório ação.txt');
    const pdf = await subir('contrato.pdf', 'application/pdf', '%PDF-1.4 teste');
    const pagina = await subir('pagina.html', 'text/html', '<script>alert(1)</script>');
    assert.equal((await subir('vazio.txt', 'text/plain', '')).status, 400);
    // Ainda não publicado: ninguém baixa; outra pessoa não usa o arquivo dela
    assert.equal((await pedir(`/anexos/${txt.dados.anexo.id}`)).status, 404);
    comoUsuario(1);
    assert.equal((await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: 'x', anexos: [txt.dados.anexo.id] })).status, 400);

    comoUsuario(2);
    const ids = [txt, pdf, pagina].map((a) => a.dados.anexo.id);
    // Sem texto vale, porque tem arquivo; sem nada, não
    const c = await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: '', anexos: ids });
    assert.equal(c.status, 201);
    assert.deepEqual(c.dados.comentarios[0].anexos.map((a) => a.nome), ['Relatório ação.txt', 'contrato.pdf', 'pagina.html']);
    assert.equal((await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: '', anexos: [] })).status, 400);
    // O mesmo arquivo não vai para outro comentário
    assert.equal((await pedir(`/cards/${G2}/comentarios`, 'POST', { texto: '', anexos: [ids[0]] })).status, 400);

    // Outra pessoa da equipe baixa, com o nome original e o conteúdo igual
    comoUsuario(1);
    assert.match((await pedir('/')).dados.cards.find((x) => x.jid === G1).ultimo_comentario.arquivos, /contrato\.pdf/);
    const baixado = await fetch(`${base}/anexos/${ids[0]}?download=1`);
    assert.equal(await baixado.text(), 'olá equipe');
    assert.ok(baixado.headers.get('content-disposition').includes(encodeURIComponent('Relatório ação.txt')));
    assert.equal((await fetch(`${base}/anexos/${ids[1]}`)).headers.get('content-disposition'), null); // PDF abre na tela
    assert.match((await fetch(`${base}/anexos/${ids[2]}`)).headers.get('content-disposition'), /^attachment/); // HTML nunca abre no CRM

    // Membro não apaga arquivo do comentário de outra pessoa; sem WhatsApp liberado, nem baixa
    const doMarcelo = await subir('proposta.pdf', 'application/pdf', '%PDF');
    await pedir(`/cards/${G1}/comentarios`, 'POST', { texto: 'segue', anexos: [doMarcelo.dados.anexo.id] });
    comoUsuario(2);
    assert.equal((await pedir(`/anexos/${doMarcelo.dados.anexo.id}`, 'DELETE')).status, 403);
    comoUsuario(3);
    assert.equal((await pedir(`/anexos/${ids[0]}`)).status, 403);

    // Apagar um arquivo tira do disco; apagar o comentário tira os que sobraram
    comoUsuario(2);
    const [cTxt, cPdf, cHtml] = ids.map(noDisco);
    assert.ok(fs.existsSync(cTxt));
    assert.deepEqual((await pedir(`/anexos/${ids[0]}`, 'DELETE')).dados.comentarios[0].anexos.length, 2);
    assert.ok(!fs.existsSync(cTxt) && fs.existsSync(cPdf));
    await pedir(`/comentarios/${c.dados.id}`, 'DELETE');
    assert.ok(!fs.existsSync(cPdf) && !fs.existsSync(cHtml));

    // Comentário só com arquivo some junto com o último arquivo
    const so = await subir('nota.txt', 'text/plain', 'a');
    await pedir(`/cards/${G2}/comentarios`, 'POST', { anexos: [so.dados.anexo.id] });
    assert.deepEqual((await pedir(`/anexos/${so.dados.anexo.id}`, 'DELETE')).dados.comentarios, []);

    // Enviado e nunca publicado: limpo depois de 24 h, no próximo envio
    const velho = await subir('esquecido.txt', 'text/plain', 'a');
    const cVelho = noDisco(velho.dados.anexo.id);
    run("UPDATE wa_grupo_anexos SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [velho.dados.anexo.id]);
    await subir('novo.txt', 'text/plain', 'a');
    assert.ok(!fs.existsSync(cVelho));
  });
});
