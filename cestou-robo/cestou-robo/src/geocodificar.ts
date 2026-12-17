// Coordenada das lojas ativas sem lat/lng (as do 014 e as criadas por NFC-e), pelo Nominatim (OpenStreetMap).
//   npm run geocodificar              grava lat, lng e coord_origem
//   npm run geocodificar -- --teste   só mostra o que acharia, sem gravar
//
// Política do Nominatim: no máximo 1 chamada por segundo (aqui, 1,1 s ou mais), User-Agent com contato e
// resultado guardado (cada loja é consultada uma vez: depois de gravada, sai da lista).
// Ordem: endereço completo (coord_origem 'geocoder'); se não achar, só o CEP ('geocoder-cep', aproximado).
// Só vale ponto dentro do DF e Entorno (lat -16,6 a -15,2; lng -48,6 a -47,0).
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
export interface Lugar { lat: string; lon: string; display_name?: string }
export type Buscar = (params: Record<string, string>) => Promise<Lugar[]>;

export function dentroDaArea(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= AREA.latMin && lat <= AREA.latMax && lng >= AREA.lngMin && lng <= AREA.lngMax;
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

/** Primeira resposta dentro da área, tentando as consultas em ordem. */
export async function geocodificarLoja(l: LojaSemCoord, buscar: Buscar): Promise<Achado | null> {
  for (const c of consultas(l)) {
    for (const lugar of await buscar(c.params)) {
      const lat = Number(lugar.lat);
      const lng = Number(lugar.lon);
      if (dentroDaArea(lat, lng)) return { lat, lng, origem: c.origem, local: lugar.display_name ?? '' };
    }
  }
  return null;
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
    console.log(`${rows.length} loja(s) ativa(s) sem coordenada${teste ? ' (modo --teste: nada é gravado)' : ''}`);
    const buscar = buscarNominatim();
    const tabela: Record<string, string | number>[] = [];
    for (const l of rows) {
      const a = await geocodificarLoja(l, buscar);
      tabela.push({
        loja: l.nome, cep: l.cep ?? '', lat: a ? Number(a.lat.toFixed(6)) : '', lng: a ? Number(a.lng.toFixed(6)) : '',
        origem: a?.origem ?? 'não achou', 'lugar no OSM': a ? a.local.slice(0, 70) : '',
      });
      if (a && !teste) {
        await pool.query(`update lojas set lat = $2, lng = $3, coord_origem = $4 where id = $1 and lat is null`, [l.id, a.lat, a.lng, a.origem]);
      }
    }
    if (tabela.length) console.table(tabela);
    if (!teste) console.log('Gravado. Confira no mapa do app; ponto errado: corrija lat/lng à mão e ponha coord_origem = \'manual\'.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
