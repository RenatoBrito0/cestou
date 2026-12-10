import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distKm, escolherPonto } from '../js/local.js';

// Coordenadas reais do CEP 72215-110 (QNM 11, Ceilândia Sul), consultadas em 09/12/2026
const ruaQnm11 = { lat: -15.8219, lng: -48.1005 };   // Nominatim (rua)
const ceiSul = { lat: -15.8377, lng: -48.1033 };     // Nominatim (bairro)
const centroBsb = { lat: -15.7797, lng: -47.9297 };  // BrasilAPI: centro da cidade, não do CEP

test('distKm: Ceilândia -> Esplanada ~ 19 km', () => {
  const d = distKm(ruaQnm11, centroBsb);
  assert.ok(d > 17 && d < 21, String(d));
});

test('CEP do DF: BrasilAPI no centro de Brasília é descartada, vale a rua conferida pelo bairro', () => {
  assert.deepEqual(escolherPonto({ rua: ruaQnm11, bairro: ceiSul, brasilapi: centroBsb }), { ...ruaQnm11, precisao: 'rua' });
});

test('sem rua: BrasilAPI longe do bairro -> fica o bairro', () => {
  assert.deepEqual(escolherPonto({ bairro: ceiSul, brasilapi: centroBsb }), { ...ceiSul, precisao: 'bairro' });
});

test('sem rua: BrasilAPI perto do bairro -> BrasilAPI (mais precisa)', () => {
  const perto = { lat: -15.83, lng: -48.10 };
  assert.deepEqual(escolherPonto({ bairro: ceiSul, brasilapi: perto }), { ...perto, precisao: 'rua' });
});

test('rua homônima em outra região -> ignorada', () => {
  assert.equal(escolherPonto({ rua: centroBsb, bairro: ceiSul }).precisao, 'bairro');
});

test('só BrasilAPI (sem bairro para conferir) -> aproximado; nada -> null', () => {
  assert.equal(escolherPonto({ brasilapi: centroBsb }).precisao, 'bairro');
  assert.equal(escolherPonto({}), null);
});
