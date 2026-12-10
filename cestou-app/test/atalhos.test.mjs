import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHIPS_INICIO, DEPARTAMENTOS, ITENS_RAPIDOS, LOCAIS_PRONTOS, LOCAL_PADRAO } from '../js/atalhos.js';

test('chips do Início: os 12 pedidos, cada um com busca por nome ou por departamento', () => {
  assert.deepEqual(CHIPS_INICIO.map((c) => c.rotulo), [
    'Arroz', 'Feijão', 'Café', 'Óleo', 'Leite', 'Açúcar', 'Limpeza', 'Higiene', 'Frango e Carne', 'Ovos', 'Manteiga e Queijo', 'Macarrão',
  ]);
  for (const c of CHIPS_INICIO) {
    assert.ok(Boolean(c.q) !== Boolean(c.departamento), c.rotulo);
    if (c.departamento) assert.ok(DEPARTAMENTOS.includes(c.departamento), c.rotulo);
    for (const p of [...(c.com ?? []), ...(c.sem ?? [])]) assert.match(p, /^[a-z ]+$/, c.rotulo); // começo de nome, sem acento
  }
});

test('departamentos: os mesmos que o robô grava em produtos.categoria', () => {
  assert.deepEqual(DEPARTAMENTOS, ['Grãos', 'Mercearia', 'Laticínios', 'Carnes e Ovos', 'Limpeza', 'Higiene']);
  const ovos = CHIPS_INICIO.find((c) => c.rotulo === 'Ovos');
  const carne = CHIPS_INICIO.find((c) => c.rotulo === 'Frango e Carne');
  assert.deepEqual([ovos.departamento, carne.departamento], ['Carnes e Ovos', 'Carnes e Ovos']);
  assert.deepEqual(ovos.com, ['ovo']);
  assert.deepEqual(carne.sem, ['ovo']);
});

test('itens rápidos da lista', () => {
  assert.deepEqual(ITENS_RAPIDOS, ['Arroz 5kg', 'Feijão 1kg', 'Café 500g', 'Óleo', 'Papel higiênico']);
});

test('local padrão: Ceilândia Sul, 10 km; Águas Lindas já vem com 30 km (o Atacadão mais perto fica a ~22 km)', () => {
  assert.equal(LOCAL_PADRAO.rotulo, 'Ceilândia Sul, DF');
  assert.equal(LOCAL_PADRAO.raio, 10);
  const al = LOCAIS_PRONTOS.find((l) => l.rotulo.startsWith('Águas Lindas'));
  assert.equal(al.raio, 30);
  for (const l of LOCAIS_PRONTOS) assert.ok(Number.isFinite(l.lat) && Number.isFinite(l.lng));
});
