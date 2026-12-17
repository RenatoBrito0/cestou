// Validação da chave de 44 dígitos digitada na tela Escanear (função pura, sem DOM).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digitosChave, dvChave, formatarChave, MSG_CHAVE, validarChaveNfce } from '../js/nfce.js';

const CHAVE = '53261106057223032022650210001508551211297793'; // Assaí Ceilândia, nov/2026, emissão normal
const HOJE = new Date(2026, 11, 17);                         // 17/12/2026
// troca os dígitos a partir de `pos` (0 = 1º) e recalcula o DV: só a regra testada falha
const com = (pos, dig) => { const b = (CHAVE.slice(0, pos) + dig + CHAVE.slice(pos + dig.length)).slice(0, 43); return b + dvChave(b); };

test('a chave real do Assaí é válida, do DF', () => {
  assert.deepEqual(validarChaveNfce(CHAVE, HOJE), { ok: true, uf: 'DF', chave: CHAVE, motivo: null });
  assert.equal(dvChave(CHAVE.slice(0, 43)), 3);
  // colada com espaços, pontos ou barras
  assert.equal(validarChaveNfce('5326 1106.0572/2303 2022 6502 1000 1508 5512 1129 7793', HOJE).ok, true);
});

test('um dígito trocado: DV errado', () => {
  const errada = CHAVE.slice(0, 10) + '9' + CHAVE.slice(11);
  assert.notEqual(errada, CHAVE);
  assert.deepEqual(validarChaveNfce(errada, HOJE), { ok: false, uf: 'DF', chave: errada, motivo: MSG_CHAVE.dv });
  assert.equal(MSG_CHAVE.dv, 'Algum número está errado. Confira a chave no cupom.');
});

test('modelo 55 (NF-e, não é cupom)', () => {
  const r = validarChaveNfce(com(20, '55'), HOJE);
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'Essa chave não é de cupom fiscal (NFC-e).');
});

test('UF 35 (SP): fora do DF e de Goiás; GO (52) passa', () => {
  const r = validarChaveNfce(com(0, '35'), HOJE);
  assert.deepEqual([r.ok, r.uf, r.motivo], [false, null, 'Por enquanto só lemos notas do DF e de Goiás.']);
  assert.deepEqual([validarChaveNfce(com(0, '52'), HOJE).ok, validarChaveNfce(com(0, '52'), HOJE).uf], [true, 'GO']);
});

test('tipo de emissão 9 (contingência): precisa do QR Code', () => {
  const r = validarChaveNfce(com(34, '9'), HOJE);
  assert.deepEqual([r.ok, r.motivo], [false, 'Essa nota precisa do QR Code. Use a câmera ou a foto.']);
});

test('mês de emissão: futuro é número errado; mais de 30 dias é nota velha (a regra do banco)', () => {
  assert.equal(validarChaveNfce(com(2, '2701'), HOJE).motivo, MSG_CHAVE.dv);                       // jan/2027
  assert.equal(validarChaveNfce(com(2, '2613'), HOJE).motivo, MSG_CHAVE.dv);                       // mês 13
  assert.equal(validarChaveNfce(com(2, '2610'), HOJE).motivo, 'Nota com mais de 30 dias: o preço já ficou velho para comparar.'); // out/2026
  assert.equal(validarChaveNfce(com(2, '2612'), HOJE).ok, true);                                  // este mês
  // novembro ainda vale até 30 dias depois do fim do mês
  assert.equal(validarChaveNfce(CHAVE, new Date(2026, 11, 30)).ok, true);
  assert.equal(validarChaveNfce(CHAVE, new Date(2027, 0, 1)).motivo, MSG_CHAVE.velha);
});

test('chave incompleta', () => {
  assert.deepEqual(validarChaveNfce('5326', HOJE), { ok: false, uf: 'DF', chave: '5326', motivo: MSG_CHAVE.tamanho });
});

test('campo: 11 blocos de 4, aceita colar com espaços, pontos ou barras, no máximo 44', () => {
  assert.equal(formatarChave(CHAVE), '5326 1106 0572 2303 2022 6502 1000 1508 5512 1129 7793');
  assert.equal(formatarChave('5326.1106/057'), '5326 1106 057');
  assert.equal(formatarChave(''), '');
  assert.equal(digitosChave(CHAVE + '999'), CHAVE);
  assert.equal(digitosChave('abc 12-3'), '123');
});
