import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preencher } from './fontes/jsonConfiguravel.js';
import { codigoInterno, extrairConteudo, normalizarGtin } from './normalizar.js';

test('extrairConteudo: medidas simples', () => {
  assert.deepEqual(extrairConteudo('Arroz Tipo 1 Camil 5kg', false), { qtd: 5, un: 'kg' });
  assert.deepEqual(extrairConteudo('Café Pilão Tradicional 500g', false), { qtd: 0.5, un: 'kg' });
  assert.deepEqual(extrairConteudo('Óleo de Soja Liza 900ml', false), { qtd: 0.9, un: 'l' });
  assert.deepEqual(extrairConteudo('Água Mineral 1,5L', false), { qtd: 1.5, un: 'l' });
  assert.deepEqual(extrairConteudo('Leite Integral 1 Litro', false), { qtd: 1, un: 'l' });
  assert.deepEqual(extrairConteudo('Sabão em Pó 1.000 g', false), { qtd: 1, un: 'kg' });
  assert.deepEqual(extrairConteudo('Leite Condensado 395 Gramas', false), { qtd: 0.395, un: 'kg' });
});

test('extrairConteudo: multipack', () => {
  assert.deepEqual(extrairConteudo('Cerveja Lata 12x350ml', false), { qtd: 4.2, un: 'l' });
  assert.deepEqual(extrairConteudo('Sabão em Barra 5 x 200g', false), { qtd: 1, un: 'kg' });
  assert.deepEqual(extrairConteudo('Cerveja Lata 350ml c/12', false), { qtd: 4.2, un: 'l' });
  assert.deepEqual(extrairConteudo('Refrigerante 2L Pack 6', false), { qtd: 12, un: 'l' });
});

test('extrairConteudo: unidades', () => {
  assert.deepEqual(extrairConteudo('Ovos Brancos 30 Unidades', false), { qtd: 30, un: 'un' });
  assert.deepEqual(extrairConteudo('Ovos Vermelhos c/30', false), { qtd: 30, un: 'un' });
  assert.deepEqual(extrairConteudo('Ovos Brancos Dúzia', false), { qtd: 12, un: 'un' });
  // rolos: conta unidades, não metros
  assert.deepEqual(extrairConteudo('Papel Higiênico 12 Rolos 30m', false), { qtd: 12, un: 'un' });
});

test('extrairConteudo: por peso e sem informação', () => {
  assert.deepEqual(extrairConteudo('Tomate Italiano kg', true), { qtd: 1, un: 'kg' });
  assert.equal(extrairConteudo('Alface Crespa', false), null);
});

test('normalizarGtin', () => {
  assert.equal(normalizarGtin('7891000100103'), '07891000100103');
  assert.equal(normalizarGtin('7891000100104'), null); // dígito verificador errado
  assert.equal(normalizarGtin('SEM GTIN'), null);
  assert.equal(normalizarGtin('2000123000004'), null); // balança
});

test('codigoInterno', () => {
  assert.equal(codigoInterno('Abacaxi Pérola Unidade', false), 'CST-ABACAXI-PEROLA');
  assert.equal(codigoInterno('ABACAXI PEROLA UN', false), 'CST-ABACAXI-PEROLA');
});

test('preencher: escapes por contexto', () => {
  const v = { consulta: 'feijão "carioca"', pagina: '2', loja: '15' };
  assert.equal(preencher('/busca?q={consulta}&p={pagina}', v, 'url'), '/busca?q=feij%C3%A3o%20%22carioca%22&p=2');
  assert.equal(
    preencher('{"q":"{consulta}","page":{pagina},"store":"{loja}"}', v, 'json'),
    '{"q":"feijão \\"carioca\\"","page":2,"store":"15"}',
  );
  assert.equal(preencher('Bearer {token}', v, 'cru'), 'Bearer {token}'); // desconhecida fica visível
});
