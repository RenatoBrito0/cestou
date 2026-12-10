export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Garante uma pausa mínima (com variação aleatória) entre requisições ao mesmo site. */
export class Limitador {
  private proxima = 0;
  constructor(private readonly intervaloMs: number) {}
  async aguardar(): Promise<void> {
    const agora = Date.now();
    const vez = Math.max(agora, this.proxima);
    this.proxima = vez + this.intervaloMs + Math.floor(Math.random() * this.intervaloMs * 0.4);
    if (vez > agora) await sleep(vez - agora);
  }
}

export class ErroHttp extends Error {
  constructor(public readonly status: number, mensagem: string) {
    super(mensagem);
  }
}
/** 401/403: o site recusou. O robô para aquela rede em vez de insistir. */
export class Bloqueado extends ErroHttp {}

const HEADERS_PADRAO: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  // Identifique-se de forma honesta, com um contato.
  'User-Agent': process.env.USER_AGENT ?? 'CestouBot/0.1 (+contato@cestou.app)',
};

export interface OpcoesReq {
  limitador: Limitador;
  metodo?: string;
  headers?: Record<string, string>;
  corpo?: string;
  tentativas?: number;
  timeoutMs?: number;
}

export async function requisitar(url: string, o: OpcoesReq): Promise<Response> {
  const tentativas = o.tentativas ?? 4;
  for (let t = 1; ; t++) {
    await o.limitador.aguardar();
    let res: Response | undefined;
    let erroRede: unknown;
    try {
      res = await fetch(url, {
        method: o.metodo ?? 'GET',
        headers: { ...HEADERS_PADRAO, ...o.headers },
        body: o.corpo,
        signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
      });
    } catch (e) {
      erroRede = e;
    }
    if (res?.ok) return res;
    if (res && (res.status === 401 || res.status === 403)) {
      throw new Bloqueado(res.status, `HTTP ${res.status} em ${url}: acesso recusado, parando esta rede`);
    }
    const repetivel = !res || res.status === 408 || res.status === 429 || res.status >= 500;
    if (!repetivel || t >= tentativas) {
      throw res
        ? new ErroHttp(res.status, `HTTP ${res.status} em ${url}`)
        : new ErroHttp(0, `Falha de rede em ${url}: ${String(erroRede)}`);
    }
    const retryAfter = Number(res?.headers.get('retry-after'));
    const espera = retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** (t - 1) + Math.random() * 1000;
    await res?.body?.cancel().catch(() => undefined);
    await sleep(Math.min(espera, 60_000));
  }
}

export async function getJson<T>(url: string, o: OpcoesReq): Promise<T> {
  const res = await requisitar(url, o);
  return (await res.json()) as T;
}

export function cookieHeader(c?: Record<string, string>): Record<string, string> {
  if (!c || !Object.keys(c).length) return {};
  return { Cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ') };
}

/** Lê os Set-Cookie de uma resposta como {nome: valor}. */
export function lerSetCookies(res: Response): Record<string, string> {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  const lista = h.getSetCookie?.() ?? [];
  const out: Record<string, string> = {};
  for (const linha of lista) {
    const par = linha.split(';')[0];
    const i = par.indexOf('=');
    if (i > 0) out[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  }
  return out;
}
