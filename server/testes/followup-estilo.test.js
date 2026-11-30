// "Aprender meu jeito de fazer follow-up" e observação interna do cartão como contexto sigiloso (0.37.0).
import { prepararBanco, limparBanco, criarLeadDireto } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ANTHROPIC_API_KEY = 'sk-ant-teste-00000000000000000000000000';
await prepararBanco();
const { run, get, exec } = await import('../src/db.js');
const { salvarConfig } = await import('../src/modules/ia/config.js');
const { definirChamadaFalsa } = await import('../src/modules/ia/cliente.js');
const fu = await import('../src/modules/ia/followup.js');
const estilo = await import('../src/modules/ia/estiloFollowup.js');

const H = 3600000;
const SEMPRE = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { inicio: '00:00', fim: '23:59' }]));
let pedidos = [];
let respostas = [];
definirChamadaFalsa(async (corpo) => {
  pedidos.push(corpo);
  const r = respostas.length > 1 ? respostas.shift() : respostas[0];
  return { texto: typeof r === 'string' ? r : JSON.stringify(r), uso: { input_tokens: 10, output_tokens: 5 }, parada: 'end_turn' };
});

async function preparar() {
  await limparBanco();
  exec('DELETE FROM ia_followups; DELETE FROM ia_registro;');
  salvarConfig({ ativo: false, horario: SEMPRE });
  fu.salvarConfigFollowup({ ativo: false, estilo: '', usar_observacoes: true, usar_estilo: true });
  estilo._paraTeste.reiniciar();
  pedidos = [];
  respostas = [{ enviar: true, mensagens: ['Oi, Ana! Conseguiu pensar no que conversamos?'] }];
}

const msg = (leadId, fromMe, texto, quando, origem = null) => run(
  `INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp, extra) VALUES (NULL, ?, ?, ?, ?, 'texto', ?, ?, ?)`,
  [leadId, `${leadId}@s.whatsapp.net`, `M${Math.random()}`, fromMe ? 1 : 0, texto, new Date(quando).toISOString(), origem ? JSON.stringify({ origem }) : null]
);

test('acha os follow-ups feitos à mão pela equipe, com resposta ou não, e ignora os automáticos', async () => {
  await preparar();
  const agora = Date.now();
  const ana = await criarLeadDireto({ nome: 'Ana Souza', telefone: '5511911114001' });
  run('UPDATE leads SET notes = ? WHERE id = ?', ['Cliente indeciso, sócio não quer gastar 5000 agora', ana]);
  msg(ana, 0, 'Oi, quero saber como funciona', agora - 10 * 24 * H);
  msg(ana, 1, 'Oi Ana! Funciona assim...', agora - 10 * 24 * H + 60000);
  // Silêncio de 2 dias depois da nossa mensagem → follow-up humano, e o lead responde
  msg(ana, 1, 'E aí, Ana, conseguiu ver com seu sócio?', agora - 8 * 24 * H);
  msg(ana, 0, 'Ainda não, semana que vem', agora - 8 * 24 * H + 3 * H);
  // Follow-up da Alice (automático): não conta
  msg(ana, 1, 'Oi! Passando aqui', agora - 4 * 24 * H, 'followup');
  // Mais um humano depois de 3 dias sem resposta → sem resposta
  msg(ana, 1, 'Ana, fechou a agenda pra gente conversar?', agora - 1 * 24 * H);

  const r = estilo.coletarFollowups({ dias: 30 });
  assert.equal(r.estatisticas.followups, 2);
  assert.equal(r.estatisticas.responderam, 1);
  assert.equal(r.estatisticas.taxa_resposta, 50);
  const txt = r.amostras.join('\n');
  assert.match(txt, /FOLLOW-UP DA EQUIPE: E aí, \[nome\], conseguiu ver com seu sócio\?/);
  assert.match(txt, /LEAD RESPONDEU: Ainda não, semana que vem/);
  assert.match(txt, /O lead NÃO respondeu/);
  assert.match(txt, /AUTOMÁTICA: Oi! Passando aqui/);
  assert.match(txt, /<observacao_interna>Cliente indeciso/);
  assert.doesNotMatch(txt, /FOLLOW-UP DA EQUIPE: Oi! Passando/);
  assert.doesNotMatch(txt, /Ana/, 'nome anonimizado');
});

test('estudar: usa o modelo escolhido e corta do texto linhas que repetem a observação interna', async () => {
  await preparar();
  const agora = Date.now();
  for (let i = 0; i < 3; i++) {
    const id = await criarLeadDireto({ nome: `Lead ${i}`, telefone: `551191111500${i}` });
    run('UPDATE leads SET notes = ? WHERE id = ?', ['sócio não quer gastar agora de jeito nenhum', id]);
    msg(id, 0, 'Oi', agora - 6 * 24 * H);
    msg(id, 1, 'Olá! Como posso ajudar?', agora - 6 * 24 * H + 60000);
    msg(id, 1, 'Conseguiu pensar?', agora - 3 * 24 * H);
  }
  respostas = ['## Tom\n- Curto e direto\n- Lembre que o sócio não quer gastar agora\n## Exemplos\n- {nome}, conseguiu pensar?'];
  const r = await estilo.estudar({ dias: 30, modelo: 'claude-opus-5-5' });
  assert.equal(pedidos[0].model, 'claude-opus-5-5');
  assert.equal(r.estatisticas.followups, 3);
  assert.match(r.estilo, /Curto e direto/);
  assert.doesNotMatch(r.estilo, /sócio não quer gastar/);
  assert.equal(r.linhas_cortadas, 1);
});

test('estudar com poucos follow-ups explica o que fazer', async () => {
  await preparar();
  await assert.rejects(() => estilo.estudar({ dias: 30, modelo: 'claude-opus-5-5' }), /Achei só 0 follow-up/);
});

test('cada toque recebe o jeito aprendido e a observação como sigilosa; mensagem que vaza é reescrita', async () => {
  await preparar();
  fu.salvarConfigFollowup({ estilo: '- Sempre retome com uma pergunta de sim ou não', usar_estilo: true });
  const id = await criarLeadDireto({ nome: 'Bruno Lima', telefone: '5511911116001' });
  run('UPDATE leads SET notes = ? WHERE id = ?', ['acha caro e o sócio não quer gastar agora', id]);
  msg(id, 0, 'Vou ver com meu sócio', Date.now() - 3 * 24 * H);
  respostas = [
    { enviar: true, mensagens: ['Bruno, sei que o sócio não quer gastar agora, mas...'] },
    { enviar: true, mensagens: ['Bruno, conseguiu conversar com seu sócio?'] },
  ];
  const r = await fu.simularToque(id);
  assert.equal(pedidos.length, 2, 'pediu para reescrever');
  const sistema = pedidos[0].system[0].text;
  assert.match(sistema, /Sempre retome com uma pergunta de sim ou não/);
  assert.match(sistema, /SIGILO/);
  assert.match(pedidos[0].messages[0].content, /<observacoes_internas>[\s\S]*acha caro/);
  assert.deepEqual(r.mensagens, ['Bruno, conseguiu conversar com seu sócio?']);
  assert.equal(r.bloqueada, null);
});

test('se continuar vazando, o teste mostra bloqueada; sem observação ligada ela nem vai ao modelo', async () => {
  await preparar();
  const id = await criarLeadDireto({ nome: 'Caio', telefone: '5511911117001' });
  run('UPDATE leads SET notes = ? WHERE id = ?', ['orçamento máximo de 3500 por mês', id]);
  msg(id, 0, 'Oi', Date.now() - 3 * 24 * H);
  respostas = [{ enviar: true, mensagens: ['Caio, pensei em algo dentro dos 3500 por mês'] }];
  const r = await fu.simularToque(id);
  assert.match(r.bloqueada, /observação interna/);

  fu.salvarConfigFollowup({ usar_observacoes: false });
  pedidos = [];
  respostas = [{ enviar: true, mensagens: ['Caio, tudo certo?'] }];
  await fu.simularToque(id);
  assert.doesNotMatch(pedidos[0].messages[0].content, /observacoes_internas|3500/);
});

test('o que o lead mesmo disse na conversa pode ser retomado, mesmo se estiver na observação', () => {
  const obs = 'quer começar em janeiro com a loja nova';
  assert.equal(estilo.trechoDaObservacao(['Você falou que quer começar em janeiro com a loja nova, certo?'], obs, { permitido: 'LEAD: quero começar em janeiro com a loja nova' }), null);
  assert.ok(estilo.trechoDaObservacao(['Você quer começar em janeiro com a loja nova?'], obs, { permitido: 'LEAD: oi' }));
  // Observação curta: a frase inteira conta
  assert.ok(estilo.trechoDaObservacao(['Sei que seu sócio indeciso...'], 'Sócio indeciso'));
  assert.ok(estilo.trechoDaObservacao(['Achei que você acha caro demais'], 'Lead bom. Acha caro demais. Ligar segunda'));
  assert.equal(estilo.trechoDaObservacao(['Conseguiu falar com seu sócio?'], 'Sócio indeciso'), null);
});

test('salvar o jeito aprendido guarda data, resumo e modelo do estudo; apagar limpa tudo', async () => {
  await preparar();
  const c = fu.salvarConfigFollowup({ estilo: '- curto', estilo_lido_ate: '2026-11-30T10:00:00.000Z', estilo_info: { followups: 12, conversas: 5, taxa_resposta: 41, modelo: 'Opus', dias: 90 }, modelo_estudo: 'claude-opus-5-5', estudo_dias: 120 });
  assert.ok(c.estilo_atualizado_em);
  assert.equal(c.estilo_info.taxa_resposta, 41);
  assert.equal(c.estudo_dias, 120);
  assert.throws(() => fu.salvarConfigFollowup({ modelo_estudo: 'modelo-que-nao-existe' }), /Modelo desconhecido/);
  const vazio = fu.salvarConfigFollowup({ estilo: '' });
  assert.equal(vazio.estilo_lido_ate, null);
  assert.equal(vazio.estilo_info, null);
  assert.equal(get('SELECT 1 AS ok') .ok, 1);
});
