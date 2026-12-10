/**
 * Acha o "seletor de loja" de um site comparando duas requisições iguais
 * feitas com lojas/CEPs diferentes (DevTools > Network > botão direito >
 * Copy > Copy as cURL (bash)). Salve cada uma num .txt e rode:
 *
 *   npm run diff-curl -- exemplos/loja-a.curl.txt exemplos/loja-b.curl.txt
 *
 * Mostra o que mudou em: URL/query, headers, cookies (incluindo os que são
 * JSON/base64, como o vtex_segment) e corpo JSON. Roda local, nada sai da máquina.
 */
import { readFileSync } from 'node:fs';

interface Req {
  url: string;
  campos: Map<string, string>; // "query.sc", "header.x-store-id", "cookie.vtex_segment.regionId", "body.variables.storeId"
}

/** Quebra a linha de comando do cURL em argumentos (aspas simples, duplas, $'..' e "\" no fim da linha). */
function tokens(cmd: string): string[] {
  const s = cmd.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ');
  const out: string[] = [];
  const re = /\$'((?:[^'\\]|\\.)*)'|'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (const m of s.matchAll(re)) {
    if (m[1] != null) out.push(m[1].replace(/\\(.)/g, '$1'));
    else if (m[2] != null) out.push(m[2]);
    else if (m[3] != null) out.push(m[3].replace(/\\(["\\$`])/g, '$1'));
    else out.push(m[4]);
  }
  return out;
}

/** Achata objetos JSON: {"a":{"b":1}} -> a.b = 1 */
function achatar(prefixo: string, v: unknown, out: Map<string, string>) {
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) achatar(`${prefixo}.${k}`, x, out);
  } else {
    out.set(prefixo, String(v));
  }
}

/** Valor de cookie que é JSON puro, URL-encoded ou base64 de JSON vira campos. */
function expandir(prefixo: string, valor: string, out: Map<string, string>) {
  const tentativas = [valor];
  try { tentativas.push(decodeURIComponent(valor)); } catch { /* ignora */ }
  try { tentativas.push(Buffer.from(decodeURIComponent(valor), 'base64').toString('utf8')); } catch { /* ignora */ }
  for (const t of tentativas) {
    const s = t.trim();
    if (!s.startsWith('{') && !s.startsWith('[')) continue;
    try {
      achatar(prefixo, JSON.parse(s), out);
      return;
    } catch { /* não era JSON */ }
  }
  out.set(prefixo, valor);
}

function ler(arquivo: string): Req {
  const args = tokens(readFileSync(arquivo, 'utf8'));
  const campos = new Map<string, string>();
  let url = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const prox = args[i + 1];
    if (a === 'curl') continue;
    if ((a === '-H' || a === '--header') && prox) {
      const j = prox.indexOf(':');
      const nome = prox.slice(0, j).trim().toLowerCase();
      const valor = prox.slice(j + 1).trim();
      if (nome === 'cookie') parseCookies(valor, campos);
      else campos.set(`header.${nome}`, valor);
      i++;
    } else if ((a === '-b' || a === '--cookie') && prox) {
      parseCookies(prox, campos);
      i++;
    } else if (/^(--data|--data-raw|--data-binary|-d)$/.test(a) && prox) {
      try {
        achatar('body', JSON.parse(prox), campos);
      } catch {
        for (const [k, v] of new URLSearchParams(prox)) campos.set(`body.${k}`, v);
      }
      i++;
    } else if ((a === '-X' || a === '--request') && prox) {
      campos.set('metodo', prox);
      i++;
    } else if (/^https?:\/\//.test(a)) {
      url = a;
    }
  }
  if (!url) throw new Error(`${arquivo}: não achei a URL. Copiou como "Copy as cURL (bash)"?`);
  const u = new URL(url);
  campos.set('url.caminho', u.origin + u.pathname);
  for (const [k, v] of u.searchParams) {
    // "variables"/"extensions" de GraphQL via GET também são JSON
    if (v.trim().startsWith('{')) expandir(`query.${k}`, v, campos);
    else campos.set(`query.${k}`, v);
  }
  return { url, campos };
}

function parseCookies(valor: string, out: Map<string, string>) {
  for (const par of valor.split(';')) {
    const j = par.indexOf('=');
    if (j <= 0) continue;
    expandir(`cookie.${par.slice(0, j).trim()}`, par.slice(j + 1).trim(), out);
  }
}

// Mudam a cada requisição e não identificam loja: escondemos para não poluir
const RUIDO = /(^header\.(sec-|user-agent|accept|referer|priority|traceparent|baggage|sentry|x-request-id|x-b3|content-length)|_ga|_gid|_fbp|_gcl|_hj|_clck|_clsk|_uet|ajs_|amplitude|__cf|cf_|_dd_s|rt=|datadome|timestamp|nonce|^query\._$|^query\.t$)/i;

const curto = (v: string | undefined) =>
  v == null ? '—' : v.length > 70 ? `${v.slice(0, 67)}...` : v;

const [arqA, arqB] = process.argv.slice(2);
if (!arqA || !arqB) {
  console.error('uso: npm run diff-curl -- <loja-a.curl.txt> <loja-b.curl.txt>');
  process.exit(1);
}
const A = ler(arqA);
const B = ler(arqB);
const chaves = [...new Set([...A.campos.keys(), ...B.campos.keys()])].sort();
const diferentes = chaves.filter((k) => A.campos.get(k) !== B.campos.get(k) && !RUIDO.test(k));

console.log(`A: ${A.url}\nB: ${B.url}\n`);
if (!diferentes.length) {
  console.log('Nenhuma diferença relevante. Duas hipóteses:');
  console.log(' 1) a loja é guardada no servidor (sessão): olhe a requisição do CEP/loja e use "preparo";');
  console.log(' 2) o site tem preço único online: cadastre como tipo=online.');
} else {
  console.log('Campos que mudaram entre as duas lojas (candidatos a seletor de loja):\n');
  console.table(diferentes.map((k) => ({ campo: k, 'loja A': curto(A.campos.get(k)), 'loja B': curto(B.campos.get(k)) })));
  const sessao = diferentes.filter((k) => /token|auth|session|sessao|jwt|bearer/i.test(k));
  if (sessao.length) {
    console.log(`\nAtenção: ${sessao.join(', ')} parece token de sessão. Não fixe na config:`);
    console.log('use "preparo" com "extrair" para obter um novo a cada coleta.');
  }
}
