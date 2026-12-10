import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consolidar, sellerDe } from './descobrir-sellers.js';

test('sellerDe acha o id em qualquer formato', () => {
  assert.equal(sellerDe('atacadaobr232_1'), 'atacadaobr232');
  assert.equal(sellerDe({ x: { id: 'AtacadaoBR61' } }), 'atacadaobr61');
  assert.equal(sellerDe({ id: '1' }), null);
});

test('consolidar junta regions e pickup-points por seller, sem repetir', () => {
  const cache = {
    'regions:72215110': [{ id: 'v2.X', sellers: [{ id: 'atacadaobr295', name: 'Atacadão Taguatinga' }] }],
    'pickup:72215110': {
      items: [
        {
          distance: 3.1,
          pickupPoint: {
            id: 'atacadaobr295_11',
            friendlyName: 'Atacadão Taguatinga',
            address: { street: 'QSB 1', number: 's/n', neighborhood: 'Taguatinga Sul', city: 'Brasília', state: 'DF', postalCode: '72015000', geoCoordinates: [-48.05, -15.84] },
          },
        },
      ],
    },
    'pickup:72010010': { items: [{ pickupPoint: { id: 'atacadaobr295_11', friendlyName: 'Atacadão Taguatinga', address: {} } }] },
  };
  const f = consolidar(cache);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0], {
    seller: 'atacadaobr295',
    nome: 'Atacadão Taguatinga',
    endereco: 'QSB 1, s/n, Taguatinga Sul',
    cep: '72015000',
    cidade: 'Brasília',
    uf: 'DF',
    lat: -15.84,
    lng: -48.05,
    regioes: ['Ceilândia', 'Taguatinga'],
  });
});

test('consolidar aceita pickup-points salvo pelo navegador (chave com caminho do Windows)', () => {
  const f = consolidar({
    'pickup:C:\\Users\\x\\pp.json': { items: [{ pickupPoint: { id: 'atacadaobr232_7', friendlyName: 'Atacadão Valparaíso', address: { city: 'Valparaíso de Goiás', state: 'GO', geoCoordinates: [-47.97, -16.06] } } }] },
  });
  assert.equal(f.length, 1);
  assert.equal(f[0].seller, 'atacadaobr232');
  assert.equal(f[0].cidade, 'Valparaíso de Goiás');
  assert.deepEqual(f[0].regioes, ['C:\\Users\\x\\pp.json']);
});
