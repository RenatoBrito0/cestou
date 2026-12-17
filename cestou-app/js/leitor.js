// Partes puras do leitor de QR Code (sem DOM): ajustes da câmera, tentativas de leitura numa foto
// e realce do cupom térmico apagado. O qr.js usa estas funções; os testes também.

/** Zoom pedido quando a câmera deixa: o QR do cupom é pequeno. Menos que o mínimo: fica sem zoom. */
const ZOOM_MIN = 1.5;
const ZOOM_MAX = 2;

/**
 * O que aplicar na câmera a partir de track.getCapabilities(): foco contínuo, zoom de 1,5x a 2x e se há
 * lanterna (Chrome dá `torch: true`; o WebKit pode dar `[false, true]`).
 */
export function ajustesCamera(caps) {
  const c = caps ?? {};
  const avancado = [];
  if (Array.isArray(c.focusMode) && c.focusMode.includes('continuous')) avancado.push({ focusMode: 'continuous' });
  const zMax = Number(c.zoom?.max);
  if (zMax >= ZOOM_MIN) avancado.push({ zoom: Math.max(Number(c.zoom.min) || 1, Math.min(ZOOM_MAX, zMax)) });
  const temLanterna = c.torch === true || (Array.isArray(c.torch) && c.torch.includes(true));
  return { temLanterna, avancado };
}

export const LADO_FOTO = 2000;   // foto do celular (4000 px ou mais) é reduzida a isso na 1ª tentativa
export const LADO_REDUZIDO = 1000;

/**
 * Tentativas, em ordem, para achar o QR numa foto: como veio, em cinza com contraste, reduzida a ~1000 px
 * (o QR grande demais também falha) e girada 90°, 180° e 270°. `lado` = maior lado da imagem desenhada.
 */
export function tentativasQr(largura, altura) {
  const maior = Math.max(largura, altura);
  const cheia = Math.min(maior, LADO_FOTO);
  const reduzida = Math.min(maior, LADO_REDUZIDO);
  const lista = [
    { lado: cheia, cinza: false, giro: 0 },
    { lado: cheia, cinza: true, giro: 0 },
    { lado: reduzida, cinza: false, giro: 0 },
    { lado: reduzida, cinza: true, giro: 0 },
    { lado: reduzida, cinza: true, giro: 90 },
    { lado: reduzida, cinza: true, giro: 180 },
    { lado: reduzida, cinza: true, giro: 270 },
  ];
  const vistas = new Set();
  return lista.filter((t) => {
    const k = `${t.lado}|${t.cinza}|${t.giro}`;
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
}

/**
 * Converte os pixels RGBA (no lugar) em cinza com o contraste esticado: o tom do 2º percentil vira preto
 * e o do 98º vira branco. Cupom térmico desbotado fica com o QR nítido.
 */
export function realcarCinza(px) {
  const n = px.length / 4;
  const lum = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const v = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
    lum[i] = v;
    hist[v]++;
  }
  const percentil = (p) => {
    const alvo = n * p;
    let soma = 0;
    for (let v = 0; v < 256; v++) { soma += hist[v]; if (soma > alvo) return v; }
    return 255;
  };
  const baixo = percentil(0.02);
  const alto = percentil(0.98);
  const faixa = Math.max(1, alto - baixo);
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(255, Math.round(((lum[i] - baixo) * 255) / faixa)));
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
  }
  return px;
}
