import { cookieHeader, lerSetCookies, Limitador, requisitar } from '../http.js';
import { numero } from '../normalizar.js';
import type { Alvo, Fonte, MapaCampos, OfertaColetada } from '../tipos.js';

/** pegar(obj, "data.items[0].price") */
export function pegar(obj: unknown, caminho?: string): unknown {
  if (!caminho) return undefined;
  let atual: unknown = obj;
  for (const parte of caminho.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (atual == null || typeof atual !== 'object') return undefined;
    atual = (atual as Record<string, unknown>)[parte];
  }
  return atual;
}

/** texto; objeto com "name"/"nome" (ex.: brand: {name}) vira o nome */
const texto = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return texto(o.name ?? o.nome ?? null);
  }
  return String(v);
};

function booleano(v: unknown, padrao: boolean): boolean {
  if (v == null) return padrao;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v > 0;
  return /^(true|1|sim|s|yes|disponivel|available|in_stock)$/i.test(String(v).trim());
}

/** Converte o JSON de UMA página em ofertas, usando o mapa de campos. */
export function mapearPagina(json: unknown, mapa: MapaCampos): OfertaColetada[] {
  const lista = pegar(json, mapa.lista);
  if (!Array.isArray(lista)) {
    throw new Error(`mapa.lista="${mapa.lista}" não aponta para um array neste JSON`);
  }
  const out: OfertaColetada[] = [];
  for (const it of lista) {
    const preco = numero(pegar(it, mapa.preco));
    const id = texto(pegar(it, mapa.id));
    const nome = texto(pegar(it, mapa.nome));
    if (!id || !nome || preco == null) continue;
    const unidade = (texto(pegar(it, mapa.unidade)) ?? '').toLowerCase();
    out.push({
      idExternoProduto: id,
      sku: texto(pegar(it, mapa.sku)),
      gtinBruto: texto(pegar(it, mapa.gtin)),
      nome,
      marca: texto(pegar(it, mapa.marca)),
      categoria: texto(pegar(it, mapa.categoria)),
      porPeso: unidade === 'kg' || unidade === 'kilo',
      preco,
      precoLista: numero(pegar(it, mapa.precoLista)),
      precoAtacado: numero(pegar(it, mapa.precoAtacado)),
      qtdMinAtacado: numero(pegar(it, mapa.qtdMinAtacado)),
      limiteMaximoUnidades: numero(pegar(it, mapa.limite)),
      disponivel: booleano(pegar(it, mapa.disponivel), true),
      url: texto(pegar(it, mapa.url)),
      promoAte: texto(pegar(it, mapa.promoAte)),
      soSite: booleano(pegar(it, mapa.soSite), false),
    });
  }
  return out;
}

type Escape = 'url' | 'json' | 'cru';

/** Troca {nome} pelos valores. Variável desconhecida fica como está (aparece no erro HTTP). */
export function preencher(modelo: string, vars: Record<string, string>, esc: Escape): string {
  return modelo.replace(/\{(\w+)\}/g, (todo, k: string) => {
    if (!(k in vars)) return todo;
    const v = vars[k];
    if (esc === 'url') return encodeURIComponent(v);
    if (esc === 'json') return JSON.stringify(v).slice(1, -1);
    return v;
  });
}

const preencherMapa = (m: Record<string, string> | undefined, vars: Record<string, string>) =>
  Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, preencher(v, vars, 'cru')]));

export function criarFonteJson(alvo: Alvo): Fonte {
  const c = alvo.config;
  if (!c.urlBusca || !c.mapa) throw new Error(`${alvo.redeSlug}: config sem urlBusca/mapa`);
  const mapa = c.mapa;
  const tam = c.tamanhoPagina ?? 20;
  const inicio = c.paginaInicial ?? 1;
  const lim = new Limitador(c.intervaloMs ?? 3000);
  let cookies: Record<string, string> = { ...c.cookies };
  const vars: Record<string, string> = {
    loja: alvo.idExternoLoja,
    cep: (c.cepLoja ?? '').replace(/\D/g, ''),
    ...c.params,
  };
  const headers = () => ({ ...preencherMapa(c.headers, vars), ...cookieHeader(cookies) });

  return {
    async preparar() {
      // Ex.: a chamada que o site faz quando você escolhe o CEP/loja, ou um login
      // anônimo que devolve token. Cookies e valores extraídos valem para a coleta toda.
      const passos = c.preparo ? (Array.isArray(c.preparo) ? c.preparo : [c.preparo]) : [];
      for (const [i, p] of passos.entries()) {
        const res = await requisitar(preencher(p.url, vars, 'url'), {
          limitador: lim,
          metodo: p.metodo ?? 'GET',
          corpo: p.corpo ? preencher(p.corpo, vars, 'json') : undefined,
          headers: { ...headers(), ...preencherMapa(p.headers, vars) },
        });
        const novos = lerSetCookies(res);
        cookies = { ...cookies, ...novos };
        const extraidos: string[] = [];
        if (p.extrair && Object.keys(p.extrair).length) {
          const json = await res.json();
          for (const [nome, caminho] of Object.entries(p.extrair)) {
            const v = pegar(json, caminho);
            if (v == null || v === '') {
              throw new Error(`preparo ${i + 1}: "${caminho}" não veio na resposta (variável {${nome}})`);
            }
            vars[nome] = String(v);
            extraidos.push(nome);
          }
        } else {
          await res.body?.cancel().catch(() => undefined);
        }
        console.log(
          `[json] ${alvo.redeSlug}: preparo ${i + 1}/${passos.length} ok` +
            ` · cookies: ${Object.keys(novos).join(', ') || 'nenhum'}` +
            ` · variáveis: ${extraidos.join(', ') || 'nenhuma'}`,
        );
      }
    },

    async coletarPagina(consulta, pagina) {
      const v = {
        ...vars,
        consulta,
        pagina: String(pagina + inicio),
        offset: String(pagina * tam),
        tamanho: String(tam),
      };
      const res = await requisitar(preencher(c.urlBusca!, v, 'url'), {
        limitador: lim,
        metodo: c.metodoBusca ?? 'GET',
        corpo: c.corpoBusca ? preencher(c.corpoBusca, v, 'json') : undefined,
        headers: c.corpoBusca ? { 'Content-Type': 'application/json', ...headers() } : headers(),
      });
      const json: unknown = await res.json();
      const ofertas = mapearPagina(json, mapa);
      const total = numero(pegar(json, mapa.total));
      const brutos = (pegar(json, mapa.lista) as unknown[]).length;
      const temMais = total != null ? (pagina + 1) * tam < total : brutos === tam;
      return { ofertas, temMais };
    },
  };
}
