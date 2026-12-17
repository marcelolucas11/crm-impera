// 0.46.0: conta do funil de vendas (a mesma função que a tela usa). Etapas e leads inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etapasPadraoDoFunil, linhasDoFunil } from '../../web/src/components/estatisticas/util.js';

const E = [
  { id: 1, nome: 'Novo', tipo: 'open', papel: 'entrada' },
  { id: 2, nome: 'Contato', tipo: 'open', papel: 'contato' },
  { id: 3, nome: 'Reunião', tipo: 'open', papel: 'reuniao' },
  { id: 4, nome: 'No-show', tipo: 'open', papel: 'no_show' },
  { id: 5, nome: 'Follow-UP', tipo: 'open', papel: null },
  { id: 6, nome: 'Fechado', tipo: 'won', papel: null },
  { id: 7, nome: 'Perdido', tipo: 'lost', papel: null },
  { id: 8, nome: 'Lista fria', tipo: 'open', papel: null },
];
const totais = (linhas) => Object.fromEntries(linhas.map((l) => [l.etapa.nome, l.total]));

test('por padrão, as colunas depois do ganho e o Perdido ficam fora do funil', () => {
  assert.deepEqual(etapasPadraoDoFunil(E), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(etapasPadraoDoFunil(E.filter((s) => s.tipo !== 'won')), [1, 2, 3, 4, 5, 8]); // sem etapa de ganho: todas menos o Perdido
});

test('No-show e colunas sem papel contam só quem passou por elas; as outras, quem chegou até ali ou além', () => {
  const leads = [
    { s: 6, p: [3] }, // fechou direto da reunião
    { s: 6, p: [] }, // fechou direto
    { s: 4, p: [3] }, // não compareceu
    { s: 3, p: [4] }, // não compareceu e remarcou
    { s: 5, p: [2] }, // em follow-up
    { s: 1, p: [] },
  ];
  const l = linhasDoFunil(leads, E, etapasPadraoDoFunil(E));
  assert.deepEqual(totais(l), { Novo: 6, Contato: 5, 'Reunião': 5, 'No-show': 2, 'Follow-UP': 1, Fechado: 2 });
  assert.deepEqual(l.filter((x) => x.desvio).map((x) => x.etapa.nome), ['No-show', 'Follow-UP']);
  assert.deepEqual(l.map((x) => x.agora), [1, 0, 1, 1, 1, 2]);
});
