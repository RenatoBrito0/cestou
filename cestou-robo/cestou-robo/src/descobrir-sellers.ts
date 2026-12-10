// Descobre as filiais (sellers) do Atacadão no DF e Entorno.
// Consulta, para cada região, as APIs públicas do checkout VTEX:
//   /api/checkout/pub/regions?country=BRA&postalCode=<CEP>&sc=1  -> sellers que atendem o CEP
//   /api/checkout/pub/pickup-points?geoCoordinates=<lng>;<lat>    -> lojas físicas próximas, com endereço e coordenadas
// Educado com o site: uma requisição a cada ~8 s, sem repetir; se vier 429 (limite), para e guarda o que já tem.
// As respostas ficam num cache (arquivo JSON): rodar de novo continua de onde parou, sem refazer o que já veio.
//
// Uso: npm run descobrir-sellers -- [arquivo-cache.json]   (padrão: exemplos/sellers-cache.json, fora do Git)
//      npm run descobrir-sellers -- --importar pickup1.json pickup2.json   (JSON salvo pelo navegador; não chama o site)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ErroHttp, Limitador, getJson } from './http.js';

const BASE = 'https://www.atacadao.com.br';

/** CEPs conferidos no ViaCEP; coordenadas aproximadas do centro de cada região. */
export const REGIOES = [
  { nome: 'Ceilândia', cep: '72215110', lat: -15.8197, lng: -48.1083 },
  { nome: 'Taguatinga', cep: '72010010', lat: -15.8333, lng: -48.0564 },
  { nome: 'Samambaia', cep: '72302000', lat: -15.876, lng: -48.088 },
  { nome: 'Águas Claras', cep: '71900100', lat: -15.8394, lng: -48.0275 },
  { nome: 'Gama', cep: '72405610', lat: -16.0175, lng: -48.065 },
  { nome: 'Sobradinho', cep: '73010000', lat: -15.6533, lng: -47.7917 },
  { nome: 'Planaltina', cep: '73310000', lat: -15.62, lng: -47.6522 },
  { nome: 'Asa Norte', cep: '70770110', lat: -15.7633, lng: -47.88 },
  { nome: 'Asa Sul', cep: '70390100', lat: -15.815, lng: -47.9 },
  { nome: 'Guará', cep: '71060000', lat: -15.8236, lng: -47.9786 },
  { nome: 'Águas Lindas', cep: '72915000', lat: -15.7617, lng: -48.2817 },
  { nome: 'Valparaíso', cep: '72874190', lat: -16.0683, lng: -47.9758 },
];

export interface Filial {
  seller: string;
  nome?: string;
  endereco?: string;
  cep?: string;
  cidade?: string;
  uf?: string;
  lat?: number;
  lng?: number;
  regioes: string[];
}

type Json = Record<string, any>;

/** Procura o id de seller (ex.: atacadaobr232) em qualquer lugar do objeto. */
export function sellerDe(x: unknown): string | null {
  const m = JSON.stringify(x ?? null).match(/atacadaobr\d+/i);
  return m ? m[0].toLowerCase() : null;
}

/** Junta, por seller, o que veio de regions (só id e nome) e de pickup-points (endereço e coordenadas). */
export function consolidar(cache: Record<string, Json>): Filial[] {
  const porSeller = new Map<string, Filial>();
  const pegar = (seller: string) => {
    let f = porSeller.get(seller);
    if (!f) porSeller.set(seller, (f = { seller, regioes: [] }));
    return f;
  };
  for (const [chave, valor] of Object.entries(cache)) {
    const i = chave.indexOf(':');
    const tipo = chave.slice(0, i);
    const ref = chave.slice(i + 1);
    const origem = REGIOES.find((r) => r.cep === ref)?.nome ?? ref;
    const marcar = (f: Filial) => {
      if (!f.regioes.includes(origem)) f.regioes.push(origem);
    };
    if (tipo === 'regions') {
      for (const region of Array.isArray(valor) ? valor : []) {
        for (const s of region?.sellers ?? []) {
          const id = sellerDe(s.id);
          if (!id) continue;
          const f = pegar(id);
          f.nome ??= s.name;
          marcar(f);
        }
      }
    } else if (tipo === 'pickup') {
      const itens = Array.isArray(valor) ? valor : (valor?.items ?? []);
      for (const item of itens) {
        const p = item?.pickupPoint ?? item;
        const id = sellerDe(p?.id) ?? sellerDe(p);
        if (!id) continue;
        const f = pegar(id);
        const a = p.address ?? {};
        f.nome = p.friendlyName ?? f.nome;
        f.endereco ??= [a.street, a.number, a.neighborhood].filter(Boolean).join(', ') || undefined;
        f.cep ??= a.postalCode;
        f.cidade ??= a.city;
        f.uf ??= a.state;
        const geo = a.geoCoordinates ?? p.geoCoordinates;
        if (Array.isArray(geo) && geo.length === 2 && f.lat == null) {
          f.lng = Number(geo[0]);
          f.lat = Number(geo[1]);
        }
        marcar(f);
      }
    }
  }
  return [...porSeller.values()].sort((a, b) => a.seller.localeCompare(b.seller, 'en', { numeric: true }));
}

async function principal() {
  const args = process.argv.slice(2);
  const iImp = args.indexOf('--importar');
  const importar = iImp >= 0 ? args.splice(iImp).slice(1) : [];
  const arquivo = args[0] ?? 'exemplos/sellers-cache.json';
  const cache: Record<string, Json> = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, 'utf8')) : {};
  // JSON do pickup-points salvo pelo navegador (quando o site limita o robô): entra no cache como 'pickup:<arquivo>'.
  for (const imp of importar) cache[`pickup:${imp}`] = JSON.parse(readFileSync(imp, 'utf8').replace(/^\uFEFF/, ''));
  if (importar.length) {
    writeFileSync(arquivo, JSON.stringify(cache, null, 1));
    console.log(`importado(s): ${importar.join(', ')}`);
  }
  const limitador = new Limitador(8000);
  const salvar = () => writeFileSync(arquivo, JSON.stringify(cache, null, 1));

  const pedidos = REGIOES.flatMap((r) => [
    { chave: `regions:${r.cep}`, url: `${BASE}/api/checkout/pub/regions?country=BRA&postalCode=${r.cep}&sc=1`, r },
    { chave: `pickup:${r.cep}`, url: `${BASE}/api/checkout/pub/pickup-points?geoCoordinates=${r.lng};${r.lat}`, r },
  ]);
  let parouPorLimite = false;
  for (const p of importar.length ? [] : pedidos) {
    if (cache[p.chave] !== undefined) continue;
    try {
      cache[p.chave] = await getJson<Json>(p.url, { limitador, tentativas: 1 });
      salvar();
      console.log(`ok   ${p.r.nome.padEnd(13)} ${p.chave.split(':')[0]}`);
    } catch (e) {
      const status = e instanceof ErroHttp ? e.status : 0;
      console.log(`erro ${p.r.nome.padEnd(13)} ${p.chave.split(':')[0]}: ${(e as Error).message}`);
      if (status === 429 || status === 401 || status === 403) {
        parouPorLimite = true;
        break;
      }
    }
  }

  const filiais = consolidar(cache);
  console.log(`\n${filiais.length} seller(s) encontrados:`);
  for (const f of filiais) {
    const geo = f.lat != null ? `${f.lat.toFixed(5)}, ${f.lng!.toFixed(5)}` : 'sem coordenada';
    console.log(`- ${f.seller}  ${f.nome ?? '?'} | ${f.endereco ?? '?'} | ${f.cidade ?? '?'}-${f.uf ?? '?'} ${f.cep ?? ''} | ${geo} | visto de: ${f.regioes.join(', ')}`);
  }
  const faltam = pedidos.filter((p) => cache[p.chave] === undefined).length;
  if (faltam) console.log(`\nFaltam ${faltam} consulta(s)${parouPorLimite ? ' (parou no limite do site; rode de novo mais tarde)' : ''}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
