import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as f from '../js/format.js';

test('moeda e preço proporcional', () => {
  assert.equal(f.moeda(7.29), 'R$ 7,29');
  assert.equal(f.moeda(null), '—');
  assert.equal(f.precoRef(5, 'kg'), 'R$ 5,00/kg');
  assert.equal(f.precoRef(8.32, 'l'), 'R$ 8,32/L');
  assert.equal(f.precoRef(null, 'kg'), '');
});

test('atacado: "R$ 7,29 un. | R$ 6,99 lev. 6+" só com desconto real', () => {
  assert.equal(f.textoAtacado(7.29, 6.99, 6), 'R$ 7,29 un. | R$ 6,99 lev. 6+');
  assert.equal(f.textoAtacado(7.29, 7.29, 6), '');
  assert.equal(f.textoAtacado(7.29, 6.99, 1), '');
  assert.equal(f.textoAtacado(7.29, null, null), '');
});

test('diferença para o 1º', () => {
  assert.equal(f.textoDiferenca(0.5, 2), '+R$ 0,50 (+2%)');
  assert.equal(f.textoDiferenca(2.3, 9.2), '+R$ 2,30 (+9,2%)');
  assert.equal(f.textoDiferenca(0, 0), '');
  assert.equal(f.textoDiferenca(null, null), '');
});

test('distância e idade', () => {
  assert.equal(f.distancia(0.62), '600 m');
  assert.equal(f.distancia(6.1), '6,1 km');
  assert.deepEqual(f.idade(0.2), { texto: 'visto há 12 min', velho: false });
  assert.deepEqual(f.idade(3.7), { texto: 'visto há 3h', velho: false });
  assert.deepEqual(f.idade(30), { texto: 'visto há 1 dia', velho: false });
  assert.deepEqual(f.idade(73), { texto: 'visto há 3 dias', velho: true });
});

test('conteúdo da embalagem', () => {
  assert.equal(f.conteudo(5, 'kg'), '5 kg');
  assert.equal(f.conteudo(0.5, 'kg'), '500 g');
  assert.equal(f.conteudo(0.9, 'l'), '900 ml');
  assert.equal(f.conteudo(30, 'un'), '30 un');
});

test('estatísticas: média ponderada pelo tempo (degrau)', () => {
  const t0 = Date.parse('2026-11-01T00:00:00Z');
  const d = 86400e3;
  const pontos = [
    { registrado_em: new Date(t0).toISOString(), preco: 10 },          // vale 20 dias
    { registrado_em: new Date(t0 + 20 * d).toISOString(), preco: 20 }, // vale 10 dias
  ];
  const st = f.estatisticas(pontos, t0 + 30 * d);
  assert.equal(st.min, 10);
  assert.equal(st.max, 20);
  assert.equal(st.atual, 20);
  assert.equal(st.media, 13.33); // (10*20 + 20*10) / 30, e não 15
  assert.equal(f.estatisticas([]), null);
});

test('CEP e rota', () => {
  assert.equal(f.limparCep('72215-110'), '72215110');
  assert.equal(f.limparCep('7221'), null);
  assert.equal(f.urlRota(-15.8, -48.1), 'https://www.google.com/maps/dir/?api=1&destination=-15.8,-48.1');
});

test('urlImagem: só https; o resto vira null', () => {
  assert.equal(f.urlImagem('https://atacadaobr.vtexassets.com/arquivos/ids/1/g.png?v=1'), 'https://atacadaobr.vtexassets.com/arquivos/ids/1/g.png?v=1');
  assert.equal(f.urlImagem('http://exemplo.com/a.png'), null);
  assert.equal(f.urlImagem('javascript:alert(1)'), null);
  assert.equal(f.urlImagem('data:image/png;base64,AAAA'), null);
  assert.equal(f.urlImagem(''), null);
  assert.equal(f.urlImagem(null), null);
  assert.equal(f.urlImagem('nao é url'), null);
});

test('etiqueta de gôndola: reais e centavos separados', () => {
  assert.deepEqual(f.etiqueta(21.99), { reais: '21', centavos: '99' });
  assert.deepEqual(f.etiqueta(1234.5), { reais: '1.234', centavos: '50' });
  assert.deepEqual(f.etiqueta(0.999), { reais: '1', centavos: '00' });
  assert.equal(f.etiqueta(null), null);
});

test('queda: "−7,1%"', () => {
  assert.equal(f.textoQueda(7.1), '−7%');
  assert.equal(f.textoQueda(12.6), '−13%');
  assert.equal(f.textoQueda(0.3), '−1%');
  assert.equal(f.textoQueda(12), '−12%');
  assert.equal(f.textoQueda(null), '');
  assert.equal(f.textoQueda(0), '');
});
