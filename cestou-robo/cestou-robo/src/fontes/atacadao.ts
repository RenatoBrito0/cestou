/**
 * Atacadão (VTEX FastStore). A descoberta é pela vitrine regional da própria loja:
 *
 *  - Coleta: /api/graphql?operationName=ProductsQuery com as categorias da prateleira oficial
 *    (category-1/2/3) e o channel da filial. É a busca do Intelligent Search que o site usa,
 *    já filtrada pelo sortimento e pelo preço da filial: 1 chamada traz até 50 produtos com
 *    offers.offers[] (unitário com minQuantity 1 e atacado com minQuantity > 1).
 *    (O caminho direto /api/io/.../intelligent-search devolve 429 para robôs: não usar.)
 *  - Reconferir: /api/graphql?operationName=BrowserProductQuery, 1 produto pelo sku.
 *
 * channel = {"salesChannel":"1","seller":"<seller>","regionId":base64("SW#<seller>")}.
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

/**
 * Prateleiras oficiais (caminho da categoria no site) da cesta do dia a dia, por departamento.
 * O departamento é o que vai para produtos.categoria. Caminhos conferidos na vitrine em 10/12/2026
 * (cream cracker fica em "biscoito-salgado"; requeijão em "cream-cheese-e-requeijao"; desinfetante em
 * "limpeza-de-banheiro/desinfetante-sanitario"). Ovos: o Taguatinga não vende no site, o SIA vende.
 */
export const PRATELEIRAS: Record<string, string[]> = {
  'Grãos': [
    '/mercearia/graos/arroz-branco', '/mercearia/graos/arroz-parboilizado', '/mercearia/graos/feijao',
    '/mercearia/farinhas/farinha-de-trigo-tradicional', '/mercearia/farinhas/farinha-de-mandioca', '/mercearia/farinhas/floco-de-arroz',
  ],
  'Mercearia': [
    '/mercearia/azeites-oleos-e-vinagres/oleo-de-soja', '/mercearia/azeites-oleos-e-vinagres/azeite',
    '/mercearia/acucar-e-adocantes/acucar', '/mercearia/cafes-chas-e-achocolatados/cafe-torrado-e-moido',
    '/mercearia/cafes-chas-e-achocolatados/achocolatado-em-po', '/mercearia/massas-e-molhos/massa-seca',
    '/mercearia/massas-e-molhos/molho-de-tomate', '/mercearia/temperos-e-condimentos/sal',
    '/mercearia/confeitaria/leite-condensado-e-mistura-lactea', '/mercearia/confeitaria/creme-culinario-e-de-leite',
    '/mercearia/biscoitos/biscoito-salgado', '/mercearia/biscoitos/biscoito-recheado',
    '/padaria-e-matinais/paes-e-torradas/pao-de-forma',
  ],
  'Laticínios': [
    '/padaria-e-matinais/leites/leite-integral', '/padaria-e-matinais/leites/leite-desnatado', '/padaria-e-matinais/leites/leite-em-po',
    '/frios-e-congelados/margarinas-e-manteigas/margarina-com-sal', '/frios-e-congelados/margarinas-e-manteigas/manteiga-com-sal',
    '/frios-e-congelados/queijos/queijo-mussarela', '/frios-e-congelados/lacteos/cream-cheese-e-requeijao',
  ],
  'Carnes e Ovos': [
    '/carnes-aves-e-peixes/aves/corte-de-frango', '/carnes-aves-e-peixes/carnes/carne-bovina',
    '/carnes-aves-e-peixes/linguicas-salsichas-e-chouricos/linguica', '/hortifruti/ovos/ovo-branco',
  ],
  'Limpeza': [
    '/limpeza/limpeza-de-roupas/lava-roupa-em-po', '/limpeza/limpeza-de-roupas/amaciante', '/limpeza/limpeza-de-cozinha/detergente',
    '/limpeza/limpeza-de-banheiro/agua-sanitaria-e-cloro', '/limpeza/limpeza-de-banheiro/desinfetante-sanitario',
  ],
  'Higiene': [
    '/higiene-e-perfumaria/papel-higienico/folha-dupla', '/higiene-e-perfumaria/sabonetes/sabonete-em-barra',
    '/higiene-e-perfumaria/higiene-bucal/creme-dental', '/higiene-e-perfumaria/desodorantes/aerossol',
  ],
};

const DEPARTAMENTO = new Map(Object.entries(PRATELEIRAS).flatMap(([d, cs]) => cs.map((c) => [c, d] as const)));

/** "/mercearia/graos/feijao/" -> "Grãos"; prateleira fora da lista -> null. */
export function departamentoDaPrateleira(caminho: string | null | undefined): string | null {
  return (caminho && DEPARTAMENTO.get(caminho.replace(/\/+$/, ''))) || null;
}

const POR_PAGINA = 50; // produtos por chamada (o site aceita até 100; 50 deixa a resposta leve)

/** Vitrine regional (ProductsQuery) de uma prateleira, na página "after" (deslocamento). */
export function urlVitrineAtacadao(baseUrl: string, caminho: string, seller: string, salesChannel = '1', first = POR_PAGINA, after = 0): string {
  const selectedFacets = [
    ...caminho.split('/').filter(Boolean).map((value, i) => ({ key: `category-${i + 1}`, value })),
    { key: 'channel', value: canalAtacadao(seller, salesChannel) },
    { key: 'locale', value: 'pt-BR' },
  ];
  const variables = { first, after: String(after), sort: 'score_desc', term: '', selectedFacets };
  return `${baseUrl}/api/graphql?operationName=ProductsQuery&variables=${encodeURIComponent(JSON.stringify(variables))}`;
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
  const caminho = crumbs.at(-1)?.item;

  return {
    idExternoProduto: String(p.sku ?? p.id),
    sku: p.id ?? null,
    // O "gtin" do GraphQL é código interno do Atacadão (dígito verificador ao acaso): nunca vira EAN.
    // O EAN oficial só vem escrito na descrição (BrowserProductQuery); sem ele, o banco usa o código pelo nome.
    gtinBruto: eanDaDescricao(p.description),
    nome: p.name,
    marca: p.brand?.name ?? null,
    categoria: departamentoDaPrateleira(crumbs.at(-2)?.item),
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

interface VitrineResposta {
  data?: { search?: { products?: { pageInfo?: { totalCount?: number }; edges?: { node: FsProduct }[] } } };
}

export function criarFonteAtacadao(alvo: Alvo): Fonte {
  const c = alvo.config;
  const baseUrl = c.baseUrl ?? 'https://www.atacadao.com.br';
  const seller = c.sellerId ?? alvo.idExternoLoja;
  const sc = c.salesChannel ?? '1';
  const lim = new Limitador(c.intervaloMs ?? 4000); // o Atacadão devolve 429 se apertar o ritmo
  const headers = { ...c.headers };

  return {
    consultasPadrao: Object.values(PRATELEIRAS).flat(),

    async coletarPagina(prateleira, pagina) {
      const after = pagina * POR_PAGINA;
      const r = await getJson<VitrineResposta>(urlVitrineAtacadao(baseUrl, prateleira, seller, sc, POR_PAGINA, after), {
        limitador: lim,
        headers,
      });
      const produtos = r.data?.search?.products;
      const nos = (produtos?.edges ?? []).map((e) => e.node);
      const departamento = departamentoDaPrateleira(prateleira);
      const ofertas: OfertaColetada[] = [];
      for (const p of nos) {
        const o = mapearProdutoAtacadao(p, seller, baseUrl);
        if (o) ofertas.push({ ...o, categoria: departamento ?? o.categoria });
      }
      if (process.env.DEBUG_FONTE) {
        console.log(`[atacadao] ${prateleira} pág. ${pagina}: ${nos.length} na vitrine, ${ofertas.length} com preço (total ${produtos?.pageInfo?.totalCount ?? '?'})`);
      }
      return { ofertas, temMais: nos.length > 0 && after + nos.length < (produtos?.pageInfo?.totalCount ?? 0) };
    },

    // Reconferir: só a consulta de preço do produto (1 chamada), sem passar pela vitrine.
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
