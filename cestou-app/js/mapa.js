// Mapa da tela de localização: Leaflet + OpenStreetMap (sem chave de API).
// Mostra o ponto escolhido, o círculo do raio e os pinos das lojas com coordenada.
// Se o Leaflet não carregou (CDN fora / sem internet), criarMapa devolve null e a tela segue sem mapa.

const CENTRO_PILOTO = [-15.82, -48.11]; // Ceilândia: área do piloto, antes de a pessoa escolher o local
const COR = { dentro: '#059669', fora: '#8A9590', voce: '#14201B' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @param {HTMLElement} el contêiner (precisa ter altura definida no CSS)
 * @param {{ compacto?: boolean }} [opcoes] compacto: mapa fixo do Início (sem arrastar nem zoom; os pinos abrem)
 * @returns {{ marcarLocal(l:{lat:number,lng:number,rotulo?:string}, raioKm:number): void,
 *             mudarRaio(raioKm:number): void, mostrarLojas(lojas:any[]): void, remover(): void } | null}
 */
export function criarMapa(el, { compacto = false } = {}) {
  const L = window.L;
  if (!L || !el) return null;

  const fixo = compacto ? { dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false } : {};
  const mapa = L.map(el, { zoomControl: !compacto, attributionControl: true, ...fixo }).setView(CENTRO_PILOTO, 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);

  let animandoZoom = false;
  mapa.on('zoomanim', () => { animandoZoom = true; });
  mapa.on('zoomend', () => { animandoZoom = false; });

  const camadaLojas = L.layerGroup().addTo(mapa);
  let lojas = [];
  let ponto = null;   // { lat, lng }
  let raioKm = null;
  let marcaVoce = null;
  let circulo = null;

  const enquadrar = () => {
    // Sem animação: se a pessoa tocar em "Ver preços" no meio de um zoom animado, o Leaflet
    // tenta mexer em camadas já removidas (erro _leaflet_pos).
    if (circulo) mapa.fitBounds(circulo.getBounds(), { padding: [12, 12], animate: false });
  };

  // Loja dentro do raio = verde; fora = cinza (continua tocável, para a pessoa ver que existe)
  const desenharLojas = () => {
    camadaLojas.clearLayers();
    for (const l of lojas) {
      const pos = L.latLng(l.lat, l.lng);
      const dentro = !ponto || pos.distanceTo(ponto) <= raioKm * 1000;
      const km = ponto ? (pos.distanceTo(ponto) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : null;
      L.circleMarker(pos, {
        radius: 8, weight: 2, color: '#fff', fillColor: dentro ? COR.dentro : COR.fora, fillOpacity: 1,
      })
        .bindPopup(
          `<strong>${esc(l.nome)}</strong>` +
          (l.rede?.nome && !l.nome.startsWith(l.rede.nome) ? `<br>${esc(l.rede.nome)}` : '') +
          (km ? `<br><span class="mapa-km">${km} km${dentro ? '' : ' · fora do raio'}</span>` : ''),
        )
        .addTo(camadaLojas);
    }
    marcaVoce?.bringToFront(); // "você" sempre por cima dos pinos
  };

  // O contêiner pode ter mudado de tamanho entre a criação e a 1ª exibição
  requestAnimationFrame(() => mapa.invalidateSize());

  return {
    marcarLocal(l, km) {
      ponto = L.latLng(l.lat, l.lng);
      raioKm = km;
      if (!marcaVoce) {
        marcaVoce = L.circleMarker(ponto, { radius: 9, weight: 4, color: '#fff', fillColor: COR.voce, fillOpacity: 1, className: 'mapa-voce' })
          .bindTooltip('Você', { direction: 'top', offset: [0, -6] })
          .addTo(mapa);
        circulo = L.circle(ponto, { radius: km * 1000, color: COR.dentro, weight: 2, fillColor: COR.dentro, fillOpacity: 0.08 })
          .addTo(mapa);
      } else {
        marcaVoce.setLatLng(ponto);
        circulo.setLatLng(ponto).setRadius(km * 1000);
      }
      desenharLojas();
      enquadrar();
    },
    mudarRaio(km) {
      raioKm = km;
      if (!circulo) return;
      circulo.setRadius(km * 1000);
      desenharLojas();
      enquadrar();
    },
    mostrarLojas(lista) {
      lojas = (lista ?? [])
        .map((l) => ({ ...l, lat: Number(l.lat), lng: Number(l.lng) }))
        .filter((l) => Number.isFinite(l.lat) && Number.isFinite(l.lng) && (l.lat || l.lng));
      desenharLojas();
    },
    // Zoom animado em andamento (botão +/−, pinça): o Leaflet termina a animação num timer e
    // quebraria (_leaflet_pos) se o mapa já tivesse sido removido. Espera o zoomend (com teto).
    remover() {
      mapa.stop();
      if (!animandoZoom) return mapa.remove();
      let feito = false;
      const fim = () => { if (!feito) { feito = true; mapa.remove(); } };
      mapa.once('zoomend', () => setTimeout(fim, 0));
      setTimeout(fim, 600);
    },
  };
}
