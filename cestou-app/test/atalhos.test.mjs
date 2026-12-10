import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHIPS_INICIO, ITENS_RAPIDOS, LOCAIS_PRONTOS, LOCAL_PADRAO } from '../js/atalhos.js';

test('chips do Início: os 8 pedidos, cada um com busca por nome ou por categorias', () => {
  assert.deepEqual(CHIPS_INICIO.map((c) => c.rotulo), ['Arroz', 'Feijão', 'Café', 'Óleo', 'Leite', 'Açúcar', 'Limpeza', 'Higiene']);
  for (const c of CHIPS_INICIO) assert.ok((c.q && !c.categorias) || (!c.q && c.categorias.length >= 3), c.rotulo);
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
