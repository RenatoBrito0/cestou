// Leitura do QR Code da NFC-e pela câmera. Usa o BarcodeDetector do navegador (Chrome/Android);
// sem ele (ex.: Safari no iPhone), carrega o jsQR do CDN só na hora de ler (com hash SRI).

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
    const escala = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight)); // leve no celular
    tela.width = Math.round(video.videoWidth * escala);
    tela.height = Math.round(video.videoHeight * escala);
    ctx.drawImage(video, 0, 0, tela.width, tela.height);
    const img = ctx.getImageData(0, 0, tela.width, tela.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

/**
 * Liga a câmera traseira no <video> e resolve com o texto do primeiro QR Code lido.
 * Para sozinho (e desliga a câmera) ao ler, ao dar erro ou quando `sinal` for abortado.
 */
export async function lerQr(video, sinal) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  const parar = () => {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    video.srcObject = stream;
    await video.play();
    const detectar = await criarDetector(video);
    while (!sinal?.aborted) {
      const texto = await detectar();
      if (texto) return texto;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new DOMException('Leitura cancelada', 'AbortError');
  } finally {
    parar();
  }
}
