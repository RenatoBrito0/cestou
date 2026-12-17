// Acesso ao Supabase via REST (PostgREST), sem SDK: RPCs, leitura de 2 tabelas (produtos, lojas) e a Edge Function ler-nfce.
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
    // "raise exception" das funções (código P0001) já vem com mensagem pronta para a tela
    let j = null;
    try { j = JSON.parse(corpo); } catch { /* corpo não é JSON */ }
    if (j?.code === 'P0001' && j.message) throw new ErroApi(j.message);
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

/** Lojas com coordenada só pelo CEP (geocodificador): o app avisa "localização aproximada" perto da Rota. */
export async function lojasAproximadas() {
  const rows = await pedir('/lojas?select=id&coord_origem=eq.geocoder-cep');
  return new Set(rows.map((r) => r.id));
}

export async function loja(id) {
  const rows = await pedir(`/lojas?id=eq.${encodeURIComponent(id)}&select=id,nome,endereco,lat,lng`);
  return rows[0] ?? null;
}

/** Lojas ativas com coordenada, para os pinos do mapa (RLS: só lojas ativas são visíveis). */
export function lojasNoMapa() {
  return pedir('/lojas?select=id,nome,lat,lng,rede:redes(nome)&lat=not.is.null&lng=not.is.null&order=nome');
}

// ---- telas novas (SQL 010)
export function buscarDepartamento({ departamento, com, sem, lat, lng, raio }, signal) {
  return rpc('cestou_buscar_departamento', {
    p_departamento: departamento, p_com: com ?? null, p_sem: sem ?? null, p_lat: lat, p_lng: lng, p_raio_km: raio,
  }, signal);
}

export function lojasPerto({ lat, lng, raio }) {
  return rpc('cestou_lojas_perto', { p_lat: lat, p_lng: lng, p_raio_km: raio });
}

export function quedas({ lat, lng, raio }) {
  return rpc('cestou_quedas', { p_lat: lat, p_lng: lng, p_raio_km: raio, p_limite: 30 });
}

export function precosDaLoja({ lojaId, q = null }, signal) {
  return rpc('cestou_loja_precos', { p_loja: lojaId, p_q: q }, signal);
}

export function compararCesta({ itens, lat, lng, raio }, signal) {
  return rpc('cestou_comparar_cesta', { p_itens: itens, p_lat: lat, p_lng: lng, p_raio_km: raio }, signal);
}

/**
 * Lê a nota pela Edge Function ler-nfce: { link } da página detalhada da SEFAZ (com token) ou { texto } colado.
 * O link e o texto não são guardados em lugar nenhum (nem aqui, nem na função).
 */
export async function lerNfce({ link = null, texto = null }) {
  if (semServidor) throw new ErroApi('App ainda sem banco de dados: preencha supabaseUrl e supabaseAnonKey em js/config.js.');
  const url = (modoDemo ? location.origin : CONFIG.supabaseUrl.replace(/\/+$/, '')) + '/functions/v1/ler-nfce';
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', headers, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ link, texto, dispositivo: dispositivo() }),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw new ErroApi('A leitura demorou demais. Tente de novo.');
    throw new ErroApi(navigator.onLine === false ? 'Sem internet.' : 'Não foi possível falar com o servidor.');
  }
  const corpo = await res.json().catch(() => null);
  if (!res.ok) throw new ErroApi(corpo?.erro ?? `Erro ${res.status} no servidor.`);
  return corpo;
}

export function reportarPreco({ lojaId, produtoId, preco, obs = null }) {
  return rpc('cestou_reportar_preco', { p_loja: lojaId, p_produto: produtoId, p_preco: preco, p_dispositivo: dispositivo(), p_obs: obs });
}

/** Id aleatório deste aparelho (sem login): só para limitar abuso nos relatos e notas. */
export function dispositivo() {
  const k = 'cestou.dispositivo.v1';
  let id = localStorage.getItem(k);
  if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) {
    id = crypto.randomUUID();
    localStorage.setItem(k, id);
  }
  return id;
}
