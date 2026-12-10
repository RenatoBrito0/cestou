// Acesso ao Supabase via REST (PostgREST), sem SDK: 3 RPCs + leitura de 2 tabelas (produtos, lojas).
import { CONFIG } from './config.js';

export const modoDemo = !CONFIG.supabaseUrl;
// O demo só existe com o servidor local (npm run demo). Publicado sem Supabase, avisa em vez de dar "Erro 404".
const semServidor = modoDemo && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const base = (modoDemo ? location.origin : CONFIG.supabaseUrl.replace(/\/+$/, '')) + '/rest/v1';
const headers = modoDemo
  ? { 'Content-Type': 'application/json' }
  : {
      'Content-Type': 'application/json',
      apikey: CONFIG.supabaseAnonKey,
      Authorization: `Bearer ${CONFIG.supabaseAnonKey}`,
    };

export class ErroApi extends Error {}

async function pedir(caminho, opcoes = {}) {
  if (semServidor) throw new ErroApi('App ainda sem banco de dados: preencha supabaseUrl e supabaseAnonKey em js/config.js.');
  let res;
  try {
    res = await fetch(base + caminho, {
      ...opcoes,
      headers: { ...headers, ...opcoes.headers },
      signal: opcoes.signal ?? AbortSignal.timeout(15000),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ErroApi(navigator.onLine === false ? 'Sem internet.' : 'Não foi possível falar com o servidor.');
  }
  if (!res.ok) {
    const corpo = await res.text().catch(() => '');
    console.error('[api]', res.status, caminho, corpo);
    throw new ErroApi(`Erro ${res.status} no servidor.`);
  }
  return res.json();
}

const rpc = (fn, args, signal) => pedir(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args), signal });

export function buscar({ q, lat, lng, raio, fardos = false }, signal) {
  return rpc('cestou_buscar', { p_q: q, p_lat: lat, p_lng: lng, p_raio_km: raio, p_incluir_fardos: fardos }, signal);
}

export function ranking({ produtoId, lat, lng, raio }) {
  return rpc('cestou_ranking', { p_produto: produtoId, p_lat: lat, p_lng: lng, p_raio_km: raio });
}

export function historico({ produtoId, lojaId, dias = 30 }) {
  return rpc('cestou_historico', { p_produto: produtoId, p_loja: lojaId, p_dias: dias });
}

export async function produto(id) {
  const rows = await pedir(`/produtos?id=eq.${encodeURIComponent(id)}&select=id,nome,marca,conteudo_qtd,conteudo_un,por_peso,imagem_url,categoria`);
  return rows[0] ?? null;
}

export async function loja(id) {
  const rows = await pedir(`/lojas?id=eq.${encodeURIComponent(id)}&select=id,nome,endereco,lat,lng`);
  return rows[0] ?? null;
}

/** Lojas ativas com coordenada, para os pinos do mapa (RLS: só lojas ativas são visíveis). */
export function lojasNoMapa() {
  return pedir('/lojas?select=id,nome,lat,lng,rede:redes(nome)&lat=not.is.null&lng=not.is.null&order=nome');
}
