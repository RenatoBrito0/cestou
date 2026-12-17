import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carregar, chipsBuscaRapida, registrar } from '../js/recentes.js';

const memoria = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('buscas recentes: mais nova no topo, sem repetir com ou sem acento, no máximo 5', () => {
  const a = memoria();
  for (const q of ['arroz', 'Café', 'feijão', 'óleo', 'leite', 'sal']) registrar(q, a);
  registrar('  cafe ', a);
  assert.deepEqual(carregar(a), ['cafe', 'sal', 'leite', 'óleo', 'feijão']);
  registrar('x', a); // 1 letra não conta
  assert.equal(carregar(a)[0], 'cafe');
});

test('armazenamento estragado não quebra o Início', () => {
  assert.deepEqual(carregar({ getItem: () => '{oops' }), []);
  assert.deepEqual(carregar(undefined), []);
});

test('Busca rápida: recentes primeiro, atalho repetido sai', () => {
  const atalhos = [{ rotulo: 'Arroz', q: 'arroz' }, { rotulo: 'Café', q: 'café' }, { rotulo: 'Limpeza', departamento: 'Limpeza' }];
  assert.deepEqual(chipsBuscaRapida(['cafe 500g', 'Arroz'], atalhos), [
    { rotulo: 'cafe 500g', q: 'cafe 500g', recente: true },
    { rotulo: 'Arroz', q: 'Arroz', recente: true },
    { rotulo: 'Café', q: 'café' },
    { rotulo: 'Limpeza', departamento: 'Limpeza' },
  ]);
});
