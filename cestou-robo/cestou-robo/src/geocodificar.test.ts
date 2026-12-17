import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consultas, dentroDaArea, distanciaM, ehPontoDeLoja, geocodificarLoja, type LojaSemCoord, type Lugar } from './geocodificar.ts';

const LOJA: LojaSemCoord = { id: '1', nome: 'Assaí Ceilândia', endereco: 'QNM 11, Lote 6, Ceilândia Sul', cidade: 'Ceilândia', uf: 'DF', cep: '72215010' };
const MERCADO = { category: 'shop', type: 'supermarket', addresstype: 'shop' };

test('área do piloto: DF e Entorno, nada fora', () => {
  assert.equal(dentroDaArea(-15.84, -48.10), true);   // Ceilândia
  assert.equal(dentroDaArea(-15.76, -48.28), true);   // Águas Lindas
  assert.equal(dentroDaArea(-23.55, -46.63), false);  // São Paulo
  assert.equal(dentroDaArea(-16.7, -48.1), false);
  assert.equal(dentroDaArea(Number.NaN, -48.1), false);
});

test('consultas: endereço completo primeiro, depois o CEP com hífen; sem CEP, só o endereço', () => {
  assert.deepEqual(consultas(LOJA), [
    { origem: 'geocoder', params: { q: 'QNM 11, Lote 6, Ceilândia Sul, Ceilândia, DF, Brasil' } },
    { origem: 'geocoder-cep', params: { postalcode: '72215-010', country: 'Brasil' } },
  ]);
  assert.deepEqual(consultas({ ...LOJA, cep: null }).map((c) => c.origem), ['geocoder']);
  assert.deepEqual(consultas({ ...LOJA, endereco: null }).map((c) => c.origem), ['geocoder-cep']);
});

test('ponto de loja: estabelecimento, prédio ou número de casa; quadra, rua, bairro e CEP não', () => {
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', ...MERCADO }), true);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'amenity', type: 'marketplace', addresstype: 'amenity' }), true);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'building', type: 'retail', addresstype: 'building' }), true);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'place', type: 'house', addresstype: 'place' }), true);
  // o caso real: "QNM 11" é uma via (centro da quadra)
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'highway', type: 'residential', addresstype: 'road' }), false);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'place', type: 'neighbourhood', addresstype: 'neighbourhood' }), false);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'boundary', type: 'administrative', addresstype: 'suburb' }), false);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'place', type: 'postcode', addresstype: 'postcode' }), false);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0', category: 'landuse', type: 'retail', addresstype: 'city_block' }), false);
  assert.equal(ehPontoDeLoja({ lat: '0', lon: '0' }), false);  // sem tipo: não dá para saber
});

test('distância em metros', () => {
  // Assaí e Dia a Dia QNM 11 (Google Maps): ~120 m
  const d = distanciaM({ lat: -15.820891, lng: -48.101069 }, { lat: -15.820518, lng: -48.102123 });
  assert.ok(d > 110 && d < 130, String(d));
  assert.equal(distanciaM({ lat: -15.8, lng: -48.1 }, { lat: -15.8, lng: -48.1 }), 0);
});

test('endereço não achado (ou fora da área): cai no CEP; nada na área: sem achado', async () => {
  const chamadas: Record<string, string>[] = [];
  const respostas: Lugar[][] = [[{ lat: '-23.5', lon: '-46.6', ...MERCADO }], [{ lat: '-15.8401', lon: '-48.1102', display_name: 'Ceilândia', ...MERCADO }]];
  const r = await geocodificarLoja(LOJA, async (p) => { chamadas.push(p); return respostas.shift() ?? []; });
  assert.deepEqual(r.achado, { lat: -15.8401, lng: -48.1102, origem: 'geocoder-cep', local: 'Ceilândia' });
  assert.equal(chamadas.length, 2);

  const so1 = await geocodificarLoja(LOJA, async (p) => (p.q ? [{ lat: '-15.83', lon: '-48.11', ...MERCADO }] : []));
  assert.equal(so1.achado?.origem, 'geocoder');

  assert.deepEqual(await geocodificarLoja(LOJA, async () => []), { achado: null, recusas: [] });
});

test('centro de quadra é recusado e a loja fica sem coordenada, com o motivo', async () => {
  const quadra: Lugar = { lat: '-15.821911', lon: '-48.100547', category: 'highway', type: 'residential', addresstype: 'road', display_name: 'QNM 11, Ceilândia' };
  const r = await geocodificarLoja(LOJA, async () => [quadra]);
  assert.equal(r.achado, null);
  assert.match(r.recusas.join(' | '), /centro de .*road/);
});

test('ponto a menos de 50 m de outra loja é recusado; a 120 m passa', async () => {
  const outras = [{ nome: 'Dia a Dia Ceilândia QNM 11', lat: -15.820518, lng: -48.102123 }];
  const colado: Lugar = { lat: '-15.8206', lon: '-48.1022', ...MERCADO };
  const r = await geocodificarLoja(LOJA, async () => [colado], outras);
  assert.equal(r.achado, null);
  assert.match(r.recusas.join(' | '), /a \d+ m de Dia a Dia Ceilândia QNM 11/);

  const longe: Lugar = { lat: '-15.820891', lon: '-48.101069', ...MERCADO };
  const ok = await geocodificarLoja(LOJA, async () => [longe], outras);
  assert.equal(ok.achado?.origem, 'geocoder');
});
