// Chegada do webhook do Yay! Forms (formato V2) de ponta a ponta: localização do lead. Dados inventados.
import { prepararBanco, limparBanco } from './ajuda.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.YAYFORMS_WEBHOOK_TOKEN = 'token-do-teste-123456';
const db = await prepararBanco();
const express = (await import('express')).default;
const yay = await import('../src/modules/yayforms/index.js');
const { extrairLocalizacao } = await import('../src/modules/yayforms/parser.js');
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
