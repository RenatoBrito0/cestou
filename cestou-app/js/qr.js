// Leitura do QR Code da NFC-e pela câmera, com o BarcodeDetector do próprio navegador
// (Chrome/Android). Sem ele (ex.: Safari no iPhone), a tela oferece colar o endereço da nota.

export async function qrSuportado() {
  if (!('BarcodeDetector' in globalThis) || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    return (await globalThis.BarcodeDetector.getSupportedFormats()).includes('qr_code');
  } catch {
    return false;
  }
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
    const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    while (!sinal?.aborted) {
      const achados = await detector.detect(video).catch(() => []);
      const texto = achados.find((a) => a.rawValue)?.rawValue;
      if (texto) return texto;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new DOMException('Leitura cancelada', 'AbortError');
  } finally {
    parar();
  }
}
