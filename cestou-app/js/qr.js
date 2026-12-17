// Leitura do QR Code da NFC-e pela câmera ou por uma foto. Usa o BarcodeDetector do navegador (Chrome/Android);
// sem ele (ex.: Safari no iPhone), carrega o jsQR do CDN só na hora de ler (com hash SRI).
// A foto é lida só no aparelho: não é enviada nem guardada.
import { ajustesCamera, realcarCinza, tentativasQr } from './leitor.js';

const JSQR = {
  src: 'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js',
  integrity: 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx',
};

async function temDetectorNativo() {
  if (!('BarcodeDetector' in globalThis)) return false;
  try {
    return (await globalThis.BarcodeDetector.getSupportedFormats()).includes('qr_code');
  } catch {
    return false;
  }
}

/** Dá para ler QR pela câmera neste navegador (nativo ou com o jsQR)? */
export async function qrSuportado() {
  return !!navigator.mediaDevices?.getUserMedia;
}

let jsqrCarregando = null;
function carregarJsQr() {
  jsqrCarregando ??= new Promise((ok, falha) => {
    const s = document.createElement('script');
    s.src = JSQR.src;
    s.integrity = JSQR.integrity;
    s.crossOrigin = 'anonymous';
    s.onload = () => (globalThis.jsQR ? ok(globalThis.jsQR) : falha(new Error('jsQR')));
    s.onerror = () => { jsqrCarregando = null; falha(new Error('Não deu para carregar o leitor de QR Code.')); };
    document.head.append(s);
  });
  return jsqrCarregando;
}

/** Função que procura um QR no quadro atual do vídeo e devolve o texto (ou null). */
async function criarDetector(video) {
  if (await temDetectorNativo()) {
    const d = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    return async () => (await d.detect(video).catch(() => [])).find((a) => a.rawValue)?.rawValue ?? null;
  }
  const jsQR = await carregarJsQr();
  const tela = document.createElement('canvas');
  const ctx = tela.getContext('2d', { willReadFrequently: true });
  return async () => {
    if (!video.videoWidth) return null;
    const escala = Math.min(1, 1080 / Math.max(video.videoWidth, video.videoHeight)); // QR pequeno: não reduz demais
    tela.width = Math.round(video.videoWidth * escala);
    tela.height = Math.round(video.videoHeight * escala);
    ctx.drawImage(video, 0, 0, tela.width, tela.height);
    const img = ctx.getImageData(0, 0, tela.width, tela.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

/**
 * Liga a câmera traseira no <video> e resolve com o texto do primeiro QR Code lido.
 * Pede resolução boa, foco contínuo e zoom de 1,5x a 2x quando a câmera deixa.
 * `aoAbrir({ temLanterna, lanterna })`: com a câmera ligada; `lanterna(true|false)` liga e desliga.
 * Para sozinho (desliga a lanterna e a câmera) ao ler, ao dar erro ou quando `sinal` for abortado.
 */
export async function lerQr(video, sinal, { aoAbrir } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
  const [faixa] = stream.getVideoTracks();
  let lanternaLigada = false;
  const lanterna = async (liga) => {
    await faixa.applyConstraints({ advanced: [{ torch: !!liga }] });
    lanternaLigada = !!liga;
  };
  const parar = async () => {
    if (lanternaLigada) await lanterna(false).catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    video.srcObject = stream;
    await video.play();
    // Capacidades só ficam certas com o vídeo rodando. Cada ajuste à parte: um recusado não derruba os outros.
    const { temLanterna, avancado } = ajustesCamera(faixa.getCapabilities?.());
    for (const a of avancado) await faixa.applyConstraints({ advanced: [a] }).catch(() => {});
    aoAbrir?.({ temLanterna, lanterna });
    const detectar = await criarDetector(video);
    while (!sinal?.aborted) {
      const texto = await detectar();
      if (texto) return texto;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new DOMException('Leitura cancelada', 'AbortError');
  } finally {
    await parar();
  }
}

/** A foto já virada como foi tirada (EXIF). createImageBitmap onde existe; senão, <img>. */
async function abrirImagem(arquivo) {
  if (globalThis.createImageBitmap) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch { /* opção não aceita */ }
    try { return await createImageBitmap(arquivo); } catch { /* formato não aceito: tenta o <img> */ }
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Desenha a imagem com o maior lado = `lado`, girada `giro` graus e, se `cinza`, com o contraste realçado. */
function desenhar(img, largura, altura, { lado, cinza, giro }) {
  const escala = lado / Math.max(largura, altura);
  const w = Math.round(largura * escala);
  const h = Math.round(altura * escala);
  const deitada = giro === 90 || giro === 270;
  const tela = document.createElement('canvas');
  tela.width = deitada ? h : w;
  tela.height = deitada ? w : h;
  const ctx = tela.getContext('2d', { willReadFrequently: true });
  ctx.translate(tela.width / 2, tela.height / 2);
  ctx.rotate((giro * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (cinza) {
    const d = ctx.getImageData(0, 0, tela.width, tela.height);
    realcarCinza(d.data);
    ctx.putImageData(d, 0, 0);
  }
  return { tela, ctx };
}

/**
 * Procura o QR Code numa foto (câmera com flash ou galeria): como veio, em cinza com contraste, reduzida a
 * ~1000 px e girada 90°, 180° e 270°. Devolve o texto do QR ou null. Tudo no aparelho.
 */
export async function lerQrDeImagem(arquivo) {
  const img = await abrirImagem(arquivo);
  try {
    const largura = img.width;
    const altura = img.height;
    if (!largura || !altura) return null;
    const nativo = (await temDetectorNativo()) ? new globalThis.BarcodeDetector({ formats: ['qr_code'] }) : null;
    let jsQR = null;
    let tentouJsQr = false;
    let semLeitor = !nativo;
    for (const t of tentativasQr(largura, altura)) {
      const { tela, ctx } = desenhar(img, largura, altura, t);
      if (nativo) {
        const r = (await nativo.detect(tela).catch(() => [])).find((a) => a.rawValue)?.rawValue;
        if (r) return r;
      }
      // reserva: o jsQR acha QR que o detector nativo às vezes perde em foto de cupom apagado
      if (!tentouJsQr) { tentouJsQr = true; jsQR = await carregarJsQr().catch(() => null); }
      if (jsQR) {
        semLeitor = false;
        const d = ctx.getImageData(0, 0, tela.width, tela.height);
        const r = jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' })?.data;
        if (r) return r;
      }
      tela.width = tela.height = 0; // libera a memória da tentativa
      await new Promise((ok) => setTimeout(ok, 0)); // deixa a tela atualizar entre as tentativas
    }
    if (semLeitor) throw new Error('Não deu para carregar o leitor de QR Code. Confira a internet ou digite a chave.');
    return null;
  } finally {
    img.close?.();
  }
}
