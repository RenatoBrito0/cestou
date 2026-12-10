import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as L from '../js/lista.js';

const arroz = { produto_id: 'p-arroz', nome: 'Arroz Camil 5kg', imagem_url: null };

test('adicionar produto: entra com qtd 1; de novo soma 1', () => {
  let l = L.adicionarProduto([], arroz);
  assert.deepEqual(l, [{ chave: 'p:p-arroz', produto_id: 'p-arroz', nome: 'Arroz Camil 5kg', imagem_url: null, qtd: 1 }]);
  l = L.adicionarProduto(l, arroz);
  assert.equal(l.length, 1);
  assert.equal(l[0].qtd, 2);
});

test('adicionar termo: ignora vazio e repetido (sem acento/maiúscula)', () => {
  let l = L.adicionarTermo([], '  Feijão 1kg ');
  assert.deepEqual(l, [{ chave: 't:feijao 1kg', termo: 'Feijão 1kg', qtd: 1 }]);
  l = L.adicionarTermo(l, 'FEIJAO 1KG');
  assert.equal(l.length, 1);
  assert.equal(l[0].qtd, 2);
  assert.equal(L.adicionarTermo(l, ' a ').length, 1);
});

test('quantidade: + e - ficam entre 1 e 99; remover tira o item', () => {
  let l = L.adicionarProduto([], arroz);
  l = L.mudarQtd(l, 'p:p-arroz', -1);
  assert.equal(l[0].qtd, 1);
  for (let i = 0; i < 120; i++) l = L.mudarQtd(l, 'p:p-arroz', +1);
  assert.equal(l[0].qtd, 99);
  assert.deepEqual(L.remover(l, 'p:p-arroz'), []);
  assert.equal(L.contar(L.adicionarTermo(l, 'café')), 2);
});

test('paraConsulta: o que vai para cestou_comparar_cesta', () => {
  const l = L.adicionarTermo(L.adicionarProduto([], arroz), 'café 500g');
  assert.deepEqual(L.paraConsulta(l), [
    { i: 0, produto_id: 'p-arroz', qtd: 1 },
    { i: 1, termo: 'café 500g', qtd: 1 },
  ]);
});

test('carregar/salvar no armazenamento; lixo vira lista vazia', () => {
  const mem = new Map();
  const armazem = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  L.salvar([{ chave: 't:oleo', termo: 'Óleo', qtd: 2 }], armazem);
  assert.deepEqual(L.carregar(armazem), [{ chave: 't:oleo', termo: 'Óleo', qtd: 2 }]);
  mem.set(L.CHAVE, '{"x":1}');
  assert.deepEqual(L.carregar(armazem), []);
  mem.set(L.CHAVE, 'nao é json');
  assert.deepEqual(L.carregar(armazem), []);
});

// Linhas no formato de cestou_comparar_cesta (uma por filial e item encontrado)
const linha = (loja, dist, item, preco, qtd = 1, horas = 5) => ({
  loja_id: loja, loja: `Loja ${loja}`, rede: 'Atacadão', distancia_km: dist, lat: 0, lng: 0,
  item, produto_id: `prod-${item}`, produto: `Produto ${item}`, imagem_url: null,
  preco, qtd, subtotal: Math.round(preco * qtd * 100) / 100, horas_desde: horas,
});
const lista3 = [{ chave: 'a' }, { chave: 'b' }, { chave: 'c' }];

test('comparar: vence o menor total entre as lojas com a lista completa; economia para o 2º', () => {
  const r = L.compararCesta(lista3, [
    linha('A', 2, 0, 10), linha('A', 2, 1, 5, 2), linha('A', 2, 2, 3),
    linha('B', 6, 0, 9), linha('B', 6, 1, 5, 2), linha('B', 6, 2, 3.5),
    linha('C', 1, 0, 1), // só tem 1 item: barato, mas incompleto
  ]);
  assert.equal(r.vencedor.loja_id, 'B');
  assert.equal(r.vencedor.total, 22.5);
  assert.equal(r.segundo.loja_id, 'A');
  assert.equal(r.economia, 0.5);
  assert.equal(r.completo, true);
  assert.deepEqual(r.lojas.map((l) => l.loja_id), ['B', 'A', 'C']);
  assert.deepEqual(r.lojas[2].faltando, [1, 2]);
});

test('comparar: empate no total -> a mais perto ganha', () => {
  const r = L.compararCesta([{ chave: 'a' }], [linha('LONGE', 9, 0, 10), linha('PERTO', 3, 0, 10)]);
  assert.equal(r.vencedor.loja_id, 'PERTO');
  assert.equal(r.economia, 0);
});

test('comparar: ninguém completo -> sem economia (totais não comparáveis) e avisa', () => {
  const r = L.compararCesta(lista3, [linha('A', 2, 0, 10), linha('A', 2, 1, 5), linha('B', 4, 0, 9), linha('B', 4, 2, 1)]);
  assert.equal(r.completo, false);
  assert.equal(r.vencedor.loja_id, 'B');      // mesmo nº de itens: menor total
  assert.equal(r.economia, null);             // faltam itens diferentes em A e B
});

test('comparar: preço com mais de 72 h aparece como antigo; sem linhas -> vazio', () => {
  const r = L.compararCesta([{ chave: 'a' }, { chave: 'b' }], [linha('A', 2, 0, 10, 1, 80), linha('A', 2, 1, 2, 1, 3)]);
  assert.deepEqual(r.vencedor.antigos, [0]);
  assert.equal(L.compararCesta(lista3, []).vencedor, null);
});
