import { prepararBanco } from './ajuda.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const db = await prepararBanco();
const { calcularEstatisticas } = await import('../src/modules/estatisticas/index.js');
const { registrarEvento } = await import('../src/events.js');

const etapas = db.all('SELECT id, name FROM stages ORDER BY position');
const [novo, contato, qualificado] = etapas;

function lead(nome, { source = 'yayforms', etapa = novo.id, criado = new Date(), utm = {} } = {}) {
  const extra = JSON.stringify({ formulario: null, form_id: 'abc', utm });
  return Number(
    db.run('INSERT INTO leads (name, source, stage_id, extra, created_at) VALUES (?, ?, ?, ?, ?)', [
      nome, source, etapa, extra, criado.toISOString(),
    ]).lastInsertRowid
  );
}

test('Calendly não aparece como origem e o formulário sem nome nunca mostra o código', () => {
  lead('Form A', { utm: { utm_campaign: 'Camp 1', UTM_MEDIUM: 'Conj 1', utm_content: 'Ad 1' } });
  lead('Form B', { utm: { utm_campaign: 'Camp 1', utm_medium: 'Conj 2' } });
  lead('Pelo Calendly', { source: 'calendly' });

  const e = calcularEstatisticas({ dias: 7 });
  assert.deepEqual(e.por_origem.map((o) => o.origem), ['yayforms']);
  assert.equal(e.por_formulario[0].formulario, 'Formulário sem nome');
  assert.equal(e.por_formulario[0].form_id, 'abc');
  assert.equal(e.leads.length, 3, 'a lista de leads do período inclui todos, inclusive os do Calendly');
  assert.deepEqual(e.leads[0].u, { utm_campaign: 'Camp 1', utm_medium: 'Conj 1', utm_content: 'Ad 1' });
  assert.deepEqual(e.chaves_utm, ['utm_campaign', 'utm_content', 'utm_medium']);
});

test('histórico de etapas entra no lead (para o funil) e a janela personalizada respeita início e fim', () => {
  const ontem = new Date(Date.now() - 86400000);
  const id = lead('Passou por qualificado', { etapa: contato.id, criado: ontem });
  registrarEvento({ leadId: id, type: 'stage_changed', data: { de: novo.name, para: qualificado.name } });
  registrarEvento({ leadId: id, type: 'stage_changed', data: { de: qualificado.name, para: contato.name } });
  registrarEvento({ leadId: id, type: 'stage_changed', data: { de: 'x', para: 'Etapa que não existe mais' } });

  const inicio = new Date(ontem.getTime() - 3600000).toISOString();
  const fim = new Date(ontem.getTime() + 3600000).toISOString();
  const e = calcularEstatisticas({ inicio, fim });
  assert.equal(e.leads.length, 1);
  assert.equal(e.entrada.novos, 1);
  assert.deepEqual(e.leads[0].p.sort(), [contato.id, qualificado.id].sort());
  assert.equal(e.leads[0].s, contato.id);
  assert.ok(e.por_dia.length >= 1 && e.por_dia.length <= 2);
});

// ------------------------------------------------------------------ 0.46.0: data de entrada e data do agendamento

const H = 3600000;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
function limpar() {
  db.run('DELETE FROM calendly_events');
  db.run('DELETE FROM lead_events');
  db.run('DELETE FROM leads');
}
function reuniao(uri, { leadId = null, inicio, agendada = null, importada = Date.now(), noShow = 0, status = 'active' }) {
  db.run(
    'INSERT INTO calendly_events (uri, lead_id, event_name, start_time, end_time, status, booked_at, created_at, no_show) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [uri, leadId, 'Reunião', iso(inicio), iso(inicio + H), status, agendada && iso(agendada), iso(importada), noShow]
  );
}

test('reuniões agendadas contam pela data do agendamento, não pela da importação', () => {
  limpar();
  const t = Date.now();
  reuniao('a', { inicio: t - 60 * D, agendada: t - 65 * D }); // importada hoje, marcada há 65 dias
  reuniao('b', { inicio: t + 2 * D, agendada: t - 2 * D });
  reuniao('c', { inicio: t + 3 * D, importada: t - D }); // sem a data do agendamento: vale a da importação
  assert.equal(calcularEstatisticas({ dias: 30 }).resultados.reunioes_agendadas, 2);
  assert.equal(calcularEstatisticas({ dias: 90 }).resultados.reunioes_agendadas, 3);
});

test('ranking por pessoa: agendadas pela marcação; realizadas e no-show pela data da reunião, só as que já passaram', async () => {
  limpar();
  const { rankingPorAmbiente } = await import('../src/modules/estatisticas/index.js');
  const { ambientePrincipal } = await import('../src/ambiente.js');
  const t = Date.now();
  db.run("INSERT INTO ambientes (nome) SELECT 'Teste' WHERE NOT EXISTS (SELECT 1 FROM ambientes)");
  const amb = ambientePrincipal() || db.get('SELECT id FROM ambientes LIMIT 1').id;
  reuniao('r1', { inicio: t - 2 * D, agendada: t - 40 * D, importada: t - 40 * D }); // marcada antes do período, aconteceu nele
  reuniao('r2', { inicio: t - 3 * D, agendada: t - 5 * D, noShow: 1 });
  reuniao('r3', { inicio: t + 5 * D, agendada: t - D }); // ainda vai acontecer
  reuniao('r4', { inicio: t - 50 * D, agendada: t - 55 * D }); // importada hoje, mas antiga
  db.run('UPDATE calendly_events SET ambiente_id = ?', [amb]);
  const [r] = rankingPorAmbiente([amb], { dias: 30 });
  assert.equal(r.reunioes_agendadas, 2);
  assert.equal(r.reunioes_realizadas, 1);
  assert.equal(r.no_show, 1);
});
