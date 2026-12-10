// Localização do usuário: CEP (ViaCEP + coordenadas) ou GPS. Guardada só no aparelho.
import { limparCep } from './format.js';

const CHAVE = 'cestou.local.v1';
export const RAIOS = [5, 10, 20, 30];

/** { lat, lng, rotulo, precisao: 'gps'|'rua'|'bairro'|'cidade', raio } | null */
export function carregar() {
  try {
    const l = JSON.parse(localStorage.getItem(CHAVE) ?? 'null');
    return l && Number.isFinite(l.lat) && Number.isFinite(l.lng) ? l : null;
  } catch {
    return null;
  }
}

export function salvar(local) {
  localStorage.setItem(CHAVE, JSON.stringify(local));
}

async function json(url, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Nominatim (OpenStreetMap): uso leve, só quando a pessoa confirma o CEP.
// A política do Nominatim pede no máximo 1 consulta por segundo: as chamadas ficam em fila.
let proximaNominatim = 0;
async function nominatim(params) {
  const espera = proximaNominatim - Date.now();
  proximaNominatim = Math.max(Date.now(), proximaNominatim) + 1100;
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', ...params });
  const r = await json(`https://nominatim.openstreetmap.org/search?${q}`);
  const p = r?.[0];
  return p ? { lat: Number(p.lat), lng: Number(p.lon) } : null;
}

/** Distância em km entre dois pontos {lat, lng} (haversine). */
export function distKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Escolhe o ponto do CEP entre as fontes, usando o bairro como âncora.
 * - BrasilAPI às vezes devolve o CENTRO DA CIDADE como se fosse o CEP. No DF isso é grave:
 *   todo CEP de Ceilândia/Taguatinga tem cidade = "Brasília" e cairia na Esplanada, a 25 km.
 * - Rua pelo nome (OSM) pode achar homônima em outra região ("Rua 10" existe em várias).
 * Por isso, rua e BrasilAPI só valem se estiverem perto do bairro (quando o bairro é conhecido).
 * @returns {{lat:number,lng:number,precisao:'rua'|'bairro'} | null}
 */
export function escolherPonto({ rua = null, bairro = null, brasilapi = null }, limiteKm = 6) {
  const pertoDoBairro = (p) => p && (!bairro || distKm(p, bairro) <= limiteKm);
  if (pertoDoBairro(rua)) return { ...rua, precisao: 'rua' };
  if (bairro && brasilapi && distKm(brasilapi, bairro) <= limiteKm / 2) return { ...brasilapi, precisao: 'rua' };
  if (bairro) return { ...bairro, precisao: 'bairro' };
  if (brasilapi) return { ...brasilapi, precisao: 'bairro' }; // sem como conferir: tratado como aproximado
  return null;
}

/**
 * CEP -> local. Junta rua (OSM), bairro (OSM) e a coordenada da BrasilAPI e escolhe com escolherPonto;
 * se nada servir, cai para a cidade (OSM). Lança Error com mensagem pronta para a tela.
 */
export async function porCep(cepBruto) {
  const cep = limparCep(cepBruto);
  if (!cep) throw new Error('Digite os 8 números do CEP.');

  let end;
  try {
    end = await json(`https://viacep.com.br/ws/${cep}/json/`);
  } catch {
    throw new Error('Não foi possível consultar o CEP agora. Tente o GPS.');
  }
  if (end?.erro) throw new Error('CEP não encontrado.');

  const rotulo = [end.bairro, end.localidade].filter(Boolean).join(', ') || `CEP ${cep}`;
  const base = { rotulo, cep };

  const tentar = (p) => p.catch(() => null);
  const brasilapi = tentar(json(`https://brasilapi.com.br/api/cep/v2/${cep}`).then((b) => {
    const c = b?.location?.coordinates;
    return c?.latitude && c?.longitude ? { lat: Number(c.latitude), lng: Number(c.longitude) } : null;
  }));
  // Nominatim em fila (1/s): bairro primeiro, porque é a âncora de conferência
  const bairro = end.bairro ? await tentar(nominatim({ q: `${end.bairro}, ${end.localidade}, ${end.uf}` })) : null;
  const rua = end.logradouro
    ? await tentar(nominatim({ street: end.logradouro, city: end.localidade, state: end.uf }))
    : null;

  const ponto = escolherPonto({ rua, bairro, brasilapi: await brasilapi });
  if (ponto) return { ...base, ...ponto };

  const cidade = await tentar(nominatim({ city: end.localidade, state: end.uf }));
  if (cidade) return { ...base, ...cidade, precisao: 'cidade' };
  throw new Error('Achamos o CEP, mas não a posição no mapa. Use o GPS.');
}

export function porGps() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Este aparelho não tem GPS disponível.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, rotulo: 'Minha localização', precisao: 'gps' }),
      (e) =>
        reject(new Error(e.code === 1
          ? 'Permissão de localização negada. Libere nas configurações ou use o CEP.'
          : 'Não foi possível pegar a localização. Tente de novo ou use o CEP.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 },
    );
  });
}
