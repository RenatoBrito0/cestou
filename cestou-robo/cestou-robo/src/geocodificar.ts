// Coordenada das lojas ativas sem lat/lng (as do 014 e as criadas por NFC-e), pelo Nominatim (OpenStreetMap).
//   npm run geocodificar              grava lat, lng e coord_origem
//   npm run geocodificar -- --teste   só mostra o que acharia, sem gravar
//
// Política do Nominatim: no máximo 1 chamada por segundo (aqui, 1,1 s ou mais), User-Agent com contato e
// resultado guardado (cada loja é consultada uma vez: depois de gravada, sai da lista).
// Ordem: endereço completo (coord_origem 'geocoder'); se não achar, só o CEP ('geocoder-cep', aproximado).
// Só vale ponto dentro do DF e Entorno (lat -16,6 a -15,2; lng -48,6 a -47,0).
// Trava: só aceita ponto de estabelecimento, prédio ou número de casa (nunca o centro de uma quadra, rua,
// bairro ou CEP) e a 50 m ou mais de qualquer outra loja já cadastrada. Recusado: a loja fica sem coordenada
// e sai no fim como "precisa de coordenada manual".
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { Limitador } from './http.js';

export const AREA = { latMin: -16.6, latMax: -15.2, lngMin: -48.6, lngMax: -47.0 } as const;
const URL_NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const UA = process.env.USER_AGENT ?? 'CestouBot/0.1 (+contato@cestou.app)';

export interface LojaSemCoord {
  id: string;
  nome: string;
  endereco: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
}
export type Origem = 'geocoder' | 'geocoder-cep';
export interface Achado { lat: number; lng: number; origem: Origem; local: string }
export interface Consulta { origem: Origem; params: Record<string, string> }
/** Resultado cru do Nominatim (jsonv2). */
export interface Lugar { lat: string; lon: string; display_name?: string; category?: string; type?: string; addresstype?: string }
export interface Ponto { lat: number; lng: number }
export interface OutraLoja extends Ponto { nome: string }
export interface Resultado { achado: Achado | null; recusas: string[] }

/** Distância mínima até outra loja: menos que isso é quase sempre o centro da quadra que as duas dividem. */
export const DISTANCIA_MIN_M = 50;
const CATEGORIAS_LOJA = new Set(['shop', 'amenity', 'building', 'office', 'craft']);
const TIPOS_LOJA = new Set(['house', 'building']);
export type Buscar = (params: Record<string, string>) => Promise<Lugar[]>;

export function dentroDaArea(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= AREA.latMin && lat <= AREA.latMax && lng >= AREA.lngMin && lng <= AREA.lngMax;
}

/** Estabelecimento, prédio ou número de casa. Via, quadra, bairro, CEP e cidade são áreas: o ponto é o centro delas. */
export function ehPontoDeLoja(l: Lugar): boolean {
  return CATEGORIAS_LOJA.has(l.category ?? '') || CATEGORIAS_LOJA.has(l.addresstype ?? '') || TIPOS_LOJA.has(l.type ?? '');
}

/** Distância em metros (haversine). */
export function distanciaM(a: Ponto, b: Ponto): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** As consultas na ordem em que são tentadas: endereço completo, depois o CEP. */
export function consultas(l: LojaSemCoord): Consulta[] {
  const lista: Consulta[] = [];
  const partes = [l.endereco, l.cidade, l.uf, 'Brasil'].map((p) => p?.trim()).filter(Boolean);
  if (l.endereco?.trim()) lista.push({ origem: 'geocoder', params: { q: partes.join(', ') } });
  const cep = (l.cep ?? '').replace(/\D/g, '');
  if (cep.length === 8) lista.push({ origem: 'geocoder-cep', params: { postalcode: `${cep.slice(0, 5)}-${cep.slice(5)}`, country: 'Brasil' } });
  return lista;
}

/** Primeira resposta que passa na trava, tentando as consultas em ordem; as recusadas vêm com o motivo. */
export async function geocodificarLoja(l: LojaSemCoord, buscar: Buscar, outras: OutraLoja[] = []): Promise<Resultado> {
  const recusas: string[] = [];
  for (const c of consultas(l)) {
    for (const lugar of await buscar(c.params)) {
      const lat = Number(lugar.lat);
      const lng = Number(lugar.lon);
      if (!dentroDaArea(lat, lng)) continue;
      if (!ehPontoDeLoja(lugar)) {
        recusas.push(`centro de ${lugar.addresstype ?? lugar.type ?? 'área'} (${lugar.category ?? '?'}/${lugar.type ?? '?'})`);
        continue;
      }
      const perto = outras
        .map((o) => ({ nome: o.nome, d: distanciaM({ lat, lng }, o) }))
        .filter((o) => o.d < DISTANCIA_MIN_M)
        .sort((a, b) => a.d - b.d)[0];
      if (perto) {
        recusas.push(`a ${Math.round(perto.d)} m de ${perto.nome}`);
        continue;
      }
      return { achado: { lat, lng, origem: c.origem, local: lugar.display_name ?? '' }, recusas };
    }
  }
  return { achado: null, recusas };
}

/** Nominatim de verdade: 1 chamada a cada 1,1 s (ou mais) e parada em 403/429. */
export function buscarNominatim(limitador = new Limitador(1100)): Buscar {
  return async (params) => {
    await limitador.aguardar();
    const q = new URLSearchParams({
      format: 'jsonv2', limit: '3', countrycodes: 'br', 'accept-language': 'pt-BR',
      viewbox: `${AREA.lngMin},${AREA.latMax},${AREA.lngMax},${AREA.latMin}`, bounded: '1', ...params,
    });
    const r = await fetch(`${URL_NOMINATIM}?${q}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 403 || r.status === 429) throw new Error(`Nominatim recusou (${r.status}): parando para respeitar o limite.`);
    if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
    return (await r.json()) as Lugar[];
  };
}

async function main(): Promise<void> {
  const teste = process.argv.includes('--teste');
  const { pool } = await import('./db.js');
  try {
    const { rows } = await pool.query<LojaSemCoord>(
      `select id, nome, endereco, cidade, uf, cep from lojas where ativa and lat is null order by nome`);
    // Todas as lojas com coordenada (ativas ou não): ponto colado numa delas é recusado
    const outras = (await pool.query<OutraLoja>(
      `select nome, lat::float8 as lat, lng::float8 as lng from lojas where lat is not null and lng is not null`)).rows;
    console.log(`${rows.length} loja(s) ativa(s) sem coordenada${teste ? ' (modo --teste: nada é gravado)' : ''}`);
    const buscar = buscarNominatim();
    const tabela: Record<string, string | number>[] = [];
    const manuais: string[] = [];
    for (const l of rows) {
      const { achado: a, recusas } = await geocodificarLoja(l, buscar, outras);
      tabela.push({
        loja: l.nome, cep: l.cep ?? '', lat: a ? Number(a.lat.toFixed(6)) : '', lng: a ? Number(a.lng.toFixed(6)) : '',
        origem: a?.origem ?? (recusas.length ? 'recusado' : 'não achou'),
        'lugar no OSM / motivo': a ? a.local.slice(0, 60) : recusas.join('; ').slice(0, 60),
      });
      if (a) {
        outras.push({ nome: l.nome, lat: a.lat, lng: a.lng });   // a próxima loja desta rodada também não pode colar nela
        if (!teste) {
          await pool.query(`update lojas set lat = $2, lng = $3, coord_origem = $4 where id = $1 and lat is null`, [l.id, a.lat, a.lng, a.origem]);
        }
      } else {
        manuais.push(l.nome);
      }
    }
    if (tabela.length) console.table(tabela);
    if (manuais.length) {
      console.log(`\nPrecisa de coordenada manual (${manuais.length}): pegue no Google Maps e grave com coord_origem = 'manual'.`);
      for (const n of manuais) console.log(`  - ${n}`);
    }
    if (!teste) console.log('Gravado. Confira no mapa do app; ponto errado: corrija lat/lng à mão e ponha coord_origem = \'manual\'.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
