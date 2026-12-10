/**
 * Atacadão (VTEX FastStore). Duas etapas, porque a busca pública legada NÃO traz
 * o preço da filial (devolve o seller "1" com preço 0):
 *
 *  1. Descoberta: /api/catalog_system/pub/products/search?ft=<termo>&O=OrderByTopSaleDESC
 *     -> só os IDs (itemId/sku) dos produtos mais vendidos daquele termo.
 *  2. Preço da filial: /api/graphql?operationName=BrowserProductQuery com o locator
 *     channel = {"salesChannel":"1","seller":"<seller>","regionId":base64("SW#<seller>")}.
 *     Traz offers.offers[] (unitário com minQuantity 1 e atacado com minQuantity > 1),
 *     precoExclusivoEcom, gtin, measurementUnit/unitMultiplier.
 *
 * id_externo_loja da filial = seller (ex.: "atacadaobr343").
 */
import { getJson, Limitador } from '../http.js';
import type { Alvo, Fonte, OfertaColetada } from '../tipos.js';

export interface FsOffer {
  availability?: string;
  price?: number;
  listPrice?: number;
  minQuantity?: number;
  seller?: { identifier?: string };
}
export interface FsProduct {
  id?: string;
  sku?: string;
  name?: string;
  gtin?: string;
  image?: { url?: string; alternateName?: string }[];
  /** HTML; às vezes traz "<li> EAN: 5601216120152 </li>" (o EAN oficial). */
  description?: string;
  brand?: { name?: string };
  offers?: { highPrice?: number; lowPrice?: number; precoExclusivoEcom?: boolean; offers?: FsOffer[] };
  breadcrumbList?: { itemListElement?: { item?: string; name?: string; position?: number }[] };
  measurementUnit?: string;
  unitMultiplier?: number;
}

/** {"salesChannel":"1","seller":"atacadaobr343","regionId":"U1cjYXRhY2FkYW9icjM0Mw=="} */
export function canalAtacadao(seller: string, salesChannel = '1'): string {
  return JSON.stringify({ salesChannel, seller, regionId: Buffer.from(`SW#${seller}`).toString('base64') });
}

export function urlProdutoAtacadao(baseUrl: string, sku: string, seller: string, salesChannel = '1'): string {
  const variables = {
    locator: [
      { key: 'channel', value: canalAtacadao(seller, salesChannel) },
      { key: 'id', value: sku },
      { key: 'locale', value: 'pt-BR' },
    ],
  };
  return `${baseUrl}/api/graphql?operationName=BrowserProductQuery&variables=${encodeURIComponent(JSON.stringify(variables))}`;
}

/** EAN escrito na descrição HTML ("EAN: 5601216120152"), se houver. */
export function eanDaDescricao(html?: string | null): string | null {
  const m = html?.match(/\bEAN\s*:?\s*(\d{8,14})\b/i);
  return m ? m[1]! : null;
}

const disponivel = (o: FsOffer) => !o.availability || /available|instock/i.test(o.availability);

/** Produto do GraphQL -> oferta do Cestou (null se a filial não vende / sem preço). */
export function mapearProdutoAtacadao(p: FsProduct | null | undefined, seller: string, baseUrl = ''): OfertaColetada | null {
  if (!p?.name) return null;
  const doSeller = (p.offers?.offers ?? []).filter(
    (o) => (!o.seller?.identifier || o.seller.identifier === seller) && (o.price ?? 0) > 0,
  );
  if (!doSeller.length) return null;

  // Unitário = menor preço sem exigência de quantidade; atacado = menor preço com minQuantity > 1
  const unit = doSeller.filter((o) => (o.minQuantity ?? 1) <= 1).sort((a, b) => a.price! - b.price!)[0];
  const atac = doSeller.filter((o) => (o.minQuantity ?? 1) > 1).sort((a, b) => a.price! - b.price!)[0];
  const base = unit ?? atac!;

  // Itens por peso: o preço JÁ VEM por kg. O unitMultiplier (ex.: 0,15 na banana) é só o passo de
  // quantidade no carrinho, não a base do preço (conferido com a resposta real em 10/12/2026).
  const porPeso = (p.measurementUnit ?? '').toLowerCase() === 'kg';
  const crumbs = p.breadcrumbList?.itemListElement ?? [];
  const categoria = crumbs.length > 1 ? crumbs[crumbs.length - 2]?.name ?? null : null;
  const caminho = crumbs.at(-1)?.item;

  return {
    idExternoProduto: String(p.sku ?? p.id),
    sku: p.id ?? null,
    // O "gtin" do GraphQL é código interno do Atacadão; o EAN da descrição é o oficial.
    // (A coleta ainda dá preferência ao items[].ean da busca legada, quando existe.)
    gtinBruto: eanDaDescricao(p.description) ?? p.gtin ?? null,
    nome: p.name,
    marca: p.brand?.name ?? null,
    categoria,
    porPeso,
    preco: base.price!,
    precoLista: base.listPrice || null,
    precoAtacado: atac ? atac.price! : null,
    qtdMinAtacado: atac ? atac.minQuantity ?? null : null,
    limiteMaximoUnidades: null,
    disponivel: doSeller.some(disponivel),
    url: caminho ? `${baseUrl}${caminho}` : null,
    promoAte: null,
    soSite: p.offers?.precoExclusivoEcom === true,
    // Sem oferta unitária (ex.: Valparaíso, Arroz Butuí só "a partir de 6"): o preço é de atacado.
    // Guarda, mas marca: o ranking unitário não mistura preço de 6+ com preço de 1 un. (regra 4).
    soAtacado: !unit,
    imagemUrl: p.image?.find((i) => i.url)?.url ?? null,
  };
}

const normalizar = (t: string) =>
  t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s+(kg|g|gr|ml|l|lt)\b/g, '$1$2');

/**
 * O produto achado combina com o termo da cesta? Exige que o nome comece pela 1ª palavra (o "o quê")
 * e, se o termo tiver medida (5kg, 500g, 900ml), a mesma medida no nome.
 *   ("arroz tipo 1 5kg", "Arroz Camil Tipo 1 5 kg") -> true
 *   ("arroz tipo 1 5kg", "Arroz Bulnez Tipo 1 1kg") -> false
 */
export function combinaComTermo(termo: string, nome: string): boolean {
  const t = normalizar(termo).split(/\s+/).filter(Boolean);
  const n = ` ${normalizar(nome).replace(/[^a-z0-9.]+/g, ' ')} `;
  if (!t.length || !n.startsWith(` ${t[0]}`)) return false; // nome de catálogo começa pelo "o quê"
  const medidas = t.filter((x) => /^\d+(\.\d+)?(kg|g|gr|ml|l|lt)$/.test(x));
  // palavras que diferenciam (carioca x preto, integral x desnatado): 5+ letras, fora a 1ª
  const distintivas = t.slice(1).filter((x) => /^[a-z]{5,}$/.test(x));
  return [...medidas, ...distintivas].every((m) => n.includes(` ${m} `));
}

const CANDIDATOS = 20; // a descoberta é 1 chamada só: pede 20 e filtra antes de consultar preço

interface VtexBusca {
  productName?: string;
  items?: { itemId: string; ean?: string }[];
}

export function criarFonteAtacadao(alvo: Alvo): Fonte {
  const c = alvo.config;
  const baseUrl = c.baseUrl ?? 'https://www.atacadao.com.br';
  const seller = c.sellerId ?? alvo.idExternoLoja;
  const sc = c.salesChannel ?? '1';
  const porTermo = c.maxProdutosPorTermo ?? 5; // quantos produtos por termo vão para a etapa de preço
  const lim = new Limitador(c.intervaloMs ?? 4000);
  const headers = { ...c.headers };
  const jaVistos = new Set<string>(); // o mesmo produto aparece em vários termos: pede o preço uma vez

  return {
    async coletarPagina(consulta, pagina) {
      // Uma "página" = 20 candidatos mais vendidos do termo; só os que combinam com o termo
      // (até N) vão para a consulta de preço, que é 1 chamada por produto.
      const from = pagina * CANDIDATOS;
      const q = new URLSearchParams({ ft: consulta, O: 'OrderByTopSaleDESC', _from: String(from), _to: String(from + CANDIDATOS - 1), sc });
      const achados = await getJson<VtexBusca[]>(`${baseUrl}/api/catalog_system/pub/products/search?${q}`, {
        limitador: lim,
        headers,
      });
      // O "gtin" do GraphQL é código interno do Atacadão (ex.: 54352907); o EAN de verdade vem da busca legada
      const eanPorSku = new Map<string, string | undefined>();
      for (const p of achados) {
        if (consulta.startsWith('/') || combinaComTermo(consulta, p.productName ?? '')) {
          for (const i of p.items ?? []) eanPorSku.set(i.itemId, i.ean);
        }
      }
      // Mais vendido no Brasil nem sempre é vendido nesta filial: segue a lista até achar N com preço,
      // com teto de 3N consultas por termo (o Atacadão devolve 429 se apertar o ritmo)
      const skus = [...eanPorSku.keys()].filter((s) => !jaVistos.has(s)).slice(0, porTermo * 3);

      if (process.env.DEBUG_FONTE) {
        console.log(`[atacadao] "${consulta}": ${achados.length} candidatos, ${eanPorSku.size} combinam`,
          achados.slice(0, 8).map((p) => p.productName));
      }
      const ofertas: OfertaColetada[] = [];
      for (const sku of skus) {
        if (ofertas.length >= porTermo) break;
        jaVistos.add(sku);
        const o = await precoDoSku(sku);
        if (o) ofertas.push({ ...o, gtinBruto: eanPorSku.get(sku) || o.gtinBruto });
      }
      return { ofertas, temMais: achados.length === CANDIDATOS && ofertas.length < porTermo };
    },

    // Reconferir: só a consulta de preço (1 chamada por produto), sem a busca legada.
    // O EAN não importa aqui: o banco casa pelo produtos_rede (id_externo_produto) antes do GTIN.
    reconferirProduto: precoDoSku,
  };

  async function precoDoSku(sku: string): Promise<OfertaColetada | null> {
    const r = await getJson<{ data?: { product?: FsProduct }; errors?: unknown[] }>(
      urlProdutoAtacadao(baseUrl, sku, seller, sc),
      { limitador: lim, headers },
    );
    const o = mapearProdutoAtacadao(r.data?.product, seller, baseUrl);
    if (!o && process.env.DEBUG_FONTE) console.log(`[atacadao] sku ${sku}: sem preço no seller ${seller}`);
    return o;
  }
}
