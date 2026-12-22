// Modelos de IA: quem tinha um modelo antigo salvo passa para o substituto em todas as telas, sem perder o histórico.
import { prepararBanco } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.IA_MODELO_PLAYBOOK = 'claude-opus-5-5'; // .env antigo
const { run } = await prepararBanco().then(() => import('../src/db.js'));
const { salvarEstado } = await import('../src/estado.js');
const ia = await import('../src/modules/ia/config.js');
const organizador = await import('../src/modules/organizador/config.js');
const followup = await import('../src/modules/ia/followup.js');
const instagram = await import('../src/modules/instagram/config.js');
const agente = await import('../src/modules/agente/config.js');
const contexto = await import('../src/modules/agente/contexto.js');
const agendados = await import('../src/modules/agente/agendados.js');

test('a lista tem só os modelos atuais, todos com preço próprio', () => {
  assert.deepEqual(ia.MODELOS.map((m) => m.id), ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2']);
  const custo = (id) => organizador.custoDaChamada(id, { input_tokens: 1e6, output_tokens: 1e6 });
  assert.equal(custo('claude-sonnet-5-6'), 12);
  assert.equal(custo('claude-opus-5-6'), 24);
  assert.equal(custo('claude-fable-5-2'), 48);
  assert.equal(custo('claude-fable-5-1'), 60);
});

test('modelo antigo salvo ou no .env vira o atual em cada tela; o que veio depois continua podendo ser salvo', () => {
  assert.equal(ia.MODELO_PLAYBOOK_PADRAO, 'claude-opus-5-6');
  salvarEstado('ia', { modelo_atendimento: 'claude-sonnet-5-5', modelo_playbook: 'claude-fable-5-1' });
  salvarEstado('organizador', { modelo: 'claude-opus-5-5' });
  salvarEstado('ia_followup', { modelo: 'claude-sonnet-5-5', modelo_estudo: 'claude-opus-5-5' });
  salvarEstado('instagram', { relatorio_modelo: 'claude-fable-5-1' });
  assert.equal(ia.lerConfig().modelo_atendimento, 'claude-sonnet-5-6');
  assert.equal(ia.configPublica().modelo_nome, 'Claude Sonnet 5.6');
  assert.equal(ia.lerConfig().modelo_playbook, 'claude-fable-5-2');
  assert.equal(organizador.lerConfig().modelo, 'claude-opus-5-6');
  assert.equal(followup.lerConfigFollowup().modelo, 'claude-sonnet-5-6');
  assert.equal(followup.lerConfigFollowup().modelo_estudo, 'claude-opus-5-6');
  assert.equal(instagram.lerConfig().relatorio_modelo, 'claude-fable-5-2');
  // Salvar outro campo não esbarra no modelo antigo; tela aberta antes da atualização ainda pode mandar o id antigo
  assert.equal(ia.salvarConfig({ empresa: 'Teste' }).modelo_atendimento, 'claude-sonnet-5-6');
  assert.equal(ia.salvarConfig({ modelo_atendimento: 'claude-opus-5-5' }).modelo_atendimento, 'claude-opus-5-6');
  assert.equal(organizador.salvarConfig({}).modelo, 'claude-opus-5-6');
  assert.equal(followup.salvarConfigFollowup({}).modelo_estudo, 'claude-opus-5-6');
  // "" no follow-up continua querendo dizer "o mesmo da Alice"
  assert.equal(followup.salvarConfigFollowup({ modelo: '' }).modelo, '');
  assert.throws(() => ia.salvarConfig({ modelo_atendimento: 'constructor' }), /Modelo desconhecido/);
});

test('assistente pessoal e agendados: usam o atual; o histórico mantém o nome antigo', () => {
  const u = Number(run("INSERT INTO users (name, email, password_hash, role) VALUES ('T', 't@exemplo.com', 'x', 'admin')").lastInsertRowid);
  agente.lerConfig(u);
  run('UPDATE agente_usuarios SET config = ? WHERE user_id = ?', [JSON.stringify({ modelo_chat: 'claude-opus-5-5', modelo_contexto: 'claude-fable-5-1' }), u]);
  assert.equal(agente.lerConfig(u).modelo_chat, 'claude-opus-5-6');
  assert.equal(contexto.estimar(u).modelo_nome, 'Claude Fable 5.2');
  assert.ok(contexto.estimar(u).custo_estimado > 0.8);
  run("INSERT INTO agente_agendados (user_id, nome, prompt, frequencia, destino, fuso, modelo) VALUES (?, 'A', 'p', ?, ?, 'America/Sao_Paulo', 'claude-sonnet-5-5')",
    [u, JSON.stringify({ tipo: 'diario', hora: '09:00' }), JSON.stringify({ tipo: 'aba' })]);
  const [a] = agendados.listarAgendados(u);
  assert.equal(a.modelo, 'claude-sonnet-5-6');
  assert.equal(a.modelo_nome, 'Claude Sonnet 5.6');
  assert.equal(ia.nomeDoModelo('claude-opus-5-5'), 'Claude Opus 5.5');
});
