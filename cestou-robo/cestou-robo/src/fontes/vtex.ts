import { cookieHeader, getJson, Limitador } from '../http.js';
import type { Alvo, ConfigColeta, Fonte, OfertaColetada } from '../tipos.js';

// Formato da busca pública VTEX (/api/catalog_system/pub/products/search).
// Conferir com o JSON real do Atacadão e ajustar se algo vier diferente.
interface VtexOffer {
  Price?: number;
  ListPrice?: number;
  AvailableQuantity?: number;
  IsAvailable?: boolean;
}
interface VtexSeller {
  sellerId: string;
  sellerName?: string;
  sellerDefault?: boolean;
  commertialOffer?: VtexOffer;
}
interface VtexItem {
  itemId: string;
  name?: string;
  ean?: string;
  measurementUnit?: string;
  unitMultiplier?: number;
  sellers?: VtexSeller[];
}
export interface VtexProduct {
  productId: string;
  productName: string;
  brand?: string;
  link?: string;
  categories?: string[];
  items?: VtexItem[];
}

const LIMITE_VTEX = 2500; // a busca legada não pagina além de _from=2500

export function mapearVtex(p: VtexProduct, c: Pick<ConfigColeta, 'sellerId'>): OfertaColetada[] {
  const out: OfertaColetada[] = [];
  for (const i of p.items ?? []) {
    const seller = c.sellerId
      ? i.sellers?.find((s) => s.sellerId === c.sellerId)
      : i.sellers?.find((s) => s.sellerDefault) ?? i.sellers?.[0];
    const of = seller?.commertialOffer;
    if (!of?.Price || of.Price <= 0) continue;

    // Itens por peso na VTEX: Price vale para unitMultiplier kg (ex.: 0,5 kg).
    const porPeso = (i.measurementUnit ?? '').toLowerCase() === 'kg';
    const mult = porPeso && i.unitMultiplier && i.unitMultiplier > 0 ? i.unitMultiplier : 1;
    const categoria = p.categories?.[0]?.split('/').filter(Boolean).pop() ?? null;

    out.push({
      idExternoProduto: i.itemId,
      sku: p.productId,
      gtinBruto: i.ean ?? null,
      nome: i.name && i.name !== p.productName ? `${p.productName} ${i.name}` : p.productName,
      marca: p.brand ?? null,
      categoria,
      porPeso,
      preco: of.Price / mult,
      precoLista: of.ListPrice ? of.ListPrice / mult : null,
      precoAtacado: null,   // TODO: mapear "a partir de N un." quando chegar o JSON do Atacadão
      qtdMinAtacado: null,
      limiteMaximoUnidades: null,
      disponivel: (of.AvailableQuantity ?? 0) > 0 || of.IsAvailable === true,
      url: p.link ?? null,
      promoAte: null,
      soSite: false,
    });
  }
  return out;
}

export function criarFonteVtex(alvo: Alvo): Fonte {
  const c = alvo.config;
  const tam = c.tamanhoPagina ?? 20;
  const lim = new Limitador(c.intervaloMs ?? 2500);
  const headers = () => ({ ...c.headers, ...cookieHeader(c.cookies) });
  let regionId = c.regionId;

  return {
    async preparar() {
      // Região de preço a partir do CEP da PRÓPRIA LOJA (não do usuário).
      if (regionId || !c.cepLoja) return;
      const q = new URLSearchParams({ country: 'BRA', postalCode: c.cepLoja.replace(/\D/g, '') });
      if (c.salesChannel) q.set('sc', c.salesChannel);
      const regioes = await getJson<{ id: string; sellers?: { id: string; name: string }[] }[]>(
        `${c.baseUrl}/api/checkout/pub/regions?${q}`,
        { limitador: lim, headers: headers() },
      );
      regionId = regioes[0]?.id;
      const sellers = regioes[0]?.sellers?.map((s) => s.id).join(', ') || 'nenhum';
      console.log(`[vtex] ${alvo.redeSlug} CEP ${c.cepLoja}: regionId=${regionId ?? 'não encontrado'} sellers=${sellers}`);
      if (!regionId) throw new Error(`CEP ${c.cepLoja} sem região na ${alvo.redeSlug}`);
    },

    async coletarPagina(consulta, pagina) {
      const from = pagina * tam;
      if (from >= LIMITE_VTEX) return { ofertas: [], temMais: false };
      const porCategoria = consulta.startsWith('/');
      const q = new URLSearchParams(c.params ?? {});
      if (!porCategoria) q.set('ft', consulta);
      q.set('_from', String(from));
      q.set('_to', String(Math.min(from + tam, LIMITE_VTEX) - 1));
      if (c.salesChannel) q.set('sc', c.salesChannel);
      if (regionId) q.set('regionId', regionId);
      const caminho = `/api/catalog_system/pub/products/search${porCategoria ? consulta : ''}`;

      const produtos = await getJson<VtexProduct[]>(`${c.baseUrl}${caminho}?${q}`, {
        limitador: lim,
        headers: headers(),
      });
      return {
        ofertas: produtos.flatMap((p) => mapearVtex(p, c)),
        temMais: produtos.length === tam,
      };
    },
  };
}
