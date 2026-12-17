import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consultas, dentroDaArea, geocodificarLoja, type LojaSemCoord, type Lugar } from './geocodificar.ts';

const LOJA: LojaSemCoord = { id: '1', nome: 'Assaí Ceilândia', endereco: 'QNM 11, Lote 6, Ceilândia Sul', cidade: 'Ceilândia', uf: 'DF', cep: '72215010' };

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

test('endereço não achado (ou fora da área): cai no CEP; nada na área: null', async () => {
  const chamadas: Record<string, string>[] = [];
  const respostas: Lugar[][] = [[{ lat: '-23.5', lon: '-46.6' }], [{ lat: '-15.8401', lon: '-48.1102', display_name: '72215-010, Ceilândia' }]];
  const r = await geocodificarLoja(LOJA, async (p) => { chamadas.push(p); return respostas.shift() ?? []; });
  assert.deepEqual(r, { lat: -15.8401, lng: -48.1102, origem: 'geocoder-cep', local: '72215-010, Ceilândia' });
  assert.equal(chamadas.length, 2);

  const so1 = await geocodificarLoja(LOJA, async (p) => (p.q ? [{ lat: '-15.83', lon: '-48.11' }] : []));
  assert.equal(so1?.origem, 'geocoder');

  assert.equal(await geocodificarLoja(LOJA, async () => []), null);
});
