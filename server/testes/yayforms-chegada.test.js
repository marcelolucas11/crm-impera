// Chegada do webhook do Yay! Forms (formato V2) de ponta a ponta: localização e formulário incompleto. Dados inventados.
import { prepararBanco, limparBanco } from './ajuda.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.YAYFORMS_WEBHOOK_TOKEN = 'token-do-teste-123456';
const db = await prepararBanco();
const express = (await import('express')).default;
const yay = await import('../src/modules/yayforms/index.js');
const { extrairLocalizacao, extrairSituacao } = await import('../src/modules/yayforms/parser.js');
const { buscarLead, listarLeads } = await import('../src/modules/leads/service.js');

const app = express();
app.use(express.json());
const calado = console.log;
console.log = () => {};
yay.default.register(app);
const servidor = app.listen(0, '127.0.0.1');
await new Promise((ok) => servidor.once('listening', ok));
test.after(() => { servidor.close(); console.log = calado; });

const GEO = {
  continent: 'South America', country_code: 'BR', country_code2: 'BR', country_name: 'Brazil', region: 'SC', state: 'Santa Catarina',
  city: 'Blumenau', zipcode: '89010', latitude: -26.9, longitude: -49.06, timezone: 'America/Sao_Paulo',
};
let seq = 0;
function resposta({ id = null, fone = null, nome = 'Pessoa Teste', geo = GEO, extra = {} } = {}) {
  seq++;
  return {
    response: {
      id: id || `resp${String(seq).padStart(12, '0')}`, formId: 'formteste0001', ipAddress: '203.0.113.9', ...(geo === undefined ? {} : { geolocation: geo }),
      tracking: { utm_source: 'ig' }, startedAt: '2026-12-01T12:00:00.000Z', createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-01T12:03:00.000Z',
      submittedAt: '2026-12-01T12:03:00.000Z',
      answers: { p1: { fieldTitle: 'Qual seu nome?', content: nome }, p2: { fieldTitle: 'Qual seu WhatsApp?', content: fone || `+55479${String(10000000 + seq)}` } },
      ...extra,
    },
  };
}
async function enviar(body) {
  const r = await fetch(`http://127.0.0.1:${servidor.address().port}/webhooks/yayforms/${process.env.YAYFORMS_WEBHOOK_TOKEN}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.json();
}

beforeEach(async () => { await limparBanco(); db.run('DELETE FROM webhook_events'); db.run('DELETE FROM calendly_events'); });

test('localização: cidade, estado, UF, país em português e CEP; sem IP nem coordenadas', async () => {
  const { lead_id: id } = await enviar(resposta());
  const lead = buscarLead(id);
  assert.deepEqual(lead.extra.localizacao, { cidade: 'Blumenau', estado: 'Santa Catarina', uf: 'SC', pais: 'Brasil', pais_codigo: 'BR', cep: '89010' });
  const guardado = db.get('SELECT extra FROM leads WHERE id = ?', [id]).extra;
  assert.doesNotMatch(guardado, /203\.0\.113|latitude|-26\.9/);
  // Não se repete nos eventos do histórico
  assert.doesNotMatch(JSON.stringify(db.all('SELECT data FROM lead_events WHERE lead_id = ?', [id])), /Blumenau/);
  // Na lista do kanban vai só o que o cartão mostra
  const daLista = listarLeads([], [])[0];
  assert.deepEqual(daLista.localizacao, { cidade: 'Blumenau', estado: 'Santa Catarina', uf: 'SC', pais: 'Brasil', pais_codigo: 'BR' });
  assert.equal(daLista.local_json, undefined);
});

test('localização: campos que faltam, valores vazios e país estrangeiro', () => {
  assert.equal(extrairLocalizacao({ response: {} }), null);
  assert.equal(extrairLocalizacao({ response: { geolocation: null } }), null);
  assert.equal(extrairLocalizacao({ response: { geolocation: { city: '-', state: '', country_name: 'Unknown' } } }), null);
  const semCidade = extrairLocalizacao({ response: { geolocation: { ...GEO, city: null } } });
  assert.equal(semCidade.cidade, null);
  assert.equal(semCidade.uf, 'SC');
  const fora = extrairLocalizacao({ response: { geolocation: { country_code: 'CL', country_name: 'Chile', region: 'Coquimbo Region', state: 'Coquimbo', city: 'La Serena' } } });
  assert.deepEqual(fora, { cidade: 'La Serena', estado: 'Coquimbo', uf: null, pais: 'Chile', pais_codigo: 'CL', cep: null });
  assert.equal(extrairLocalizacao({ response: { geolocation: { country_name: 'Nowhereland' } } }).pais, 'Nowhereland');
});

test('localização: nova resposta sem localização não apaga; com localização, atualiza', async () => {
  const fone = '+5547988887777';
  const { lead_id: id } = await enviar(resposta({ fone }));
  await enviar(resposta({ fone, geo: null }));
  assert.equal(buscarLead(id).extra.localizacao.cidade, 'Blumenau');
  const r = await enviar(resposta({ fone, geo: { ...GEO, city: 'Itajaí' } }));
  assert.equal(r.lead_id, id);
  assert.equal(buscarLead(id).extra.localizacao.cidade, 'Itajaí');
});

test('localização: leads antigos são preenchidos pelos webhooks guardados, e rodar de novo não muda nada', async () => {
  const { lead_id: id } = await enviar(resposta());
  const { lead_id: sem } = await enviar(resposta({ geo: null }));
  db.run("UPDATE leads SET extra = json_remove(extra, '$.localizacao')");
  const antes = db.get('SELECT updated_at FROM leads WHERE id = ?', [id]).updated_at;
  assert.equal(yay.preencherLocalizacaoDosAntigos(), 1);
  assert.equal(buscarLead(id).extra.localizacao.cidade, 'Blumenau');
  assert.equal(buscarLead(sem).extra.localizacao, undefined);
  assert.equal(db.get('SELECT updated_at FROM leads WHERE id = ?', [id]).updated_at, antes);
  assert.equal(yay.preencherLocalizacaoDosAntigos(), 0);
});

// ------------------------------------------------------------------ formulário incompleto

const incompleta = (op = {}) => { const b = resposta(op); delete b.response.submittedAt; return b; };

test('formulário: resposta V2 sem "submittedAt" é incompleta; quando a pessoa termina, vira completa no mesmo cartão', async () => {
  const b = incompleta({ id: 'respparcial0001' });
  assert.deepEqual(extrairSituacao(b), { completo: false, sinal: 'sem submittedAt' });
  const { lead_id: id, novo } = await enviar(b);
  assert.equal(novo, true);
  assert.equal(buscarLead(id).form_partial, true);
  assert.equal(db.get("SELECT count(*) AS n FROM lead_events WHERE lead_id = ? AND type = 'form_partial'", [id]).n, 1);
  b.response.submittedAt = '2026-12-01T12:20:00.000Z';
  b.response.answers.p3 = { fieldTitle: 'Está de acordo?', content: 'Sim' };
  const r = await enviar(b);
  assert.equal(r.lead_id, id);
  assert.equal(buscarLead(id).form_partial, false);
  assert.equal(db.get("SELECT count(*) AS n FROM lead_events WHERE lead_id = ? AND type = 'form_completed'", [id]).n, 1);
});

test('formulário: outros formatos sem nenhum sinal continuam contando como completos', () => {
  assert.equal(extrairSituacao({ response: { answers: {}, createdAt: '2026-12-01T12:00:00Z' } }).completo, true);
  assert.equal(extrairSituacao({ answers: { a: 'x' } }).completo, true);
  assert.equal(extrairSituacao(resposta()).completo, true);
  assert.equal(extrairSituacao({ response: { answers: {}, startedAt: '2026-12-01T12:00:00Z', completed: true } }).completo, true);
});

test('formulário: leads antigos marcados como completos são corrigidos uma vez, sem criar evento', async () => {
  const { lead_id: parou } = await enviar(incompleta());
  const fone = '+5547977776666';
  const { lead_id: terminou } = await enviar(incompleta({ fone }));
  await enviar(resposta({ fone })); // respondeu de novo e terminou
  db.run("UPDATE leads SET extra = json_set(extra, '$.parcial', json('false'))"); // como a versão 0.45 gravava
  const eventos = () => db.get('SELECT count(*) AS n FROM lead_events').n;
  const antes = eventos();
  assert.equal(yay.corrigirParciaisAntigos(), 1);
  assert.equal(buscarLead(parou).form_partial, true);
  assert.equal(buscarLead(terminou).form_partial, false);
  assert.equal(eventos(), antes);
  assert.equal(yay.corrigirParciaisAntigos(), 0);
});
