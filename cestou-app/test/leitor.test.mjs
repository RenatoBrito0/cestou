// Partes puras do leitor de QR: ajustes da câmera, tentativas na foto e realce do cupom apagado.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ajustesCamera, realcarCinza, tentativasQr } from '../js/leitor.js';

test('câmera: foco contínuo, zoom de 1,5x a 2x quando dá, lanterna só se a câmera tiver', () => {
  assert.deepEqual(ajustesCamera({ torch: true, focusMode: ['manual', 'continuous'], zoom: { min: 1, max: 8 } }),
    { temLanterna: true, avancado: [{ focusMode: 'continuous' }, { zoom: 2 }] });
  assert.deepEqual(ajustesCamera({ zoom: { min: 1, max: 1.6 } }), { temLanterna: false, avancado: [{ zoom: 1.6 }] });
  assert.deepEqual(ajustesCamera({ zoom: { min: 1, max: 1.2 } }), { temLanterna: false, avancado: [] }); // pouco zoom: deixa
  assert.deepEqual(ajustesCamera({ torch: [false, true] }).temLanterna, true);                         // formato do WebKit
  assert.deepEqual(ajustesCamera({ torch: false }), { temLanterna: false, avancado: [] });
  assert.deepEqual(ajustesCamera(undefined), { temLanterna: false, avancado: [] });                    // sem getCapabilities (Firefox)
});

test('foto: original, cinza com contraste, ~1000 px, depois girada 90°, 180° e 270°', () => {
  const t = tentativasQr(4000, 3000);
  assert.deepEqual(t.map((x) => [x.lado, x.cinza, x.giro]), [
    [2000, false, 0], [2000, true, 0], [1000, false, 0], [1000, true, 0], [1000, true, 90], [1000, true, 180], [1000, true, 270],
  ]);
  // foto pequena: não aumenta e não repete a mesma tentativa
  const p = tentativasQr(800, 600);
  assert.deepEqual(p.map((x) => [x.lado, x.cinza, x.giro]), [[800, false, 0], [800, true, 0], [800, true, 90], [800, true, 180], [800, true, 270]]);
});

test('cupom apagado: cinza esticado para usar do preto ao branco', () => {
  // pixels entre 150 e 200 (papel térmico desbotado)
  const px = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) px.set([150 + Math.floor(i / 2), 150 + Math.floor(i / 2), 150 + Math.floor(i / 2), 255], i * 4);
  realcarCinza(px);
  const cinza = Array.from({ length: 100 }, (_, i) => px[i * 4]);
  assert.ok(Math.min(...cinza) <= 5 && Math.max(...cinza) >= 250, `${Math.min(...cinza)}..${Math.max(...cinza)}`);
  assert.ok(cinza.every((v, i) => i === 0 || v >= cinza[i - 1]), 'mantém a ordem');
  assert.ok(Array.from({ length: 100 }, (_, i) => px[i * 4] === px[i * 4 + 1] && px[i * 4 + 1] === px[i * 4 + 2]).every(Boolean));
  // imagem lisa não quebra (sem divisão por zero)
  const liso = new Uint8ClampedArray([120, 120, 120, 255, 120, 120, 120, 255]);
  realcarCinza(liso);
  assert.ok(Array.from(liso).every((v) => Number.isFinite(v)));
});
