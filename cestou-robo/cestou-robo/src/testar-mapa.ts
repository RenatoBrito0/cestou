/**
 * Testa o mapeamento com um JSON salvo da aba Network, sem internet e sem banco.
 *   npx tsx src/testar-mapa.ts atacadao exemplos/atacadao-vitrine.json atacadaobr14
 *   npx tsx src/testar-mapa.ts json exemplos/super-adega.json exemplos/super-adega.mapa.json
 */
import { readFileSync } from 'node:fs';
import { mapearProdutoAtacadao, type FsProduct } from './fontes/atacadao.js';
import { mapearPagina } from './fontes/jsonConfiguravel.js';
import { mapearVtex, type VtexProduct } from './fontes/vtex.js';
import { paraLinha } from './normalizar.js';
import type { MapaCampos, OfertaColetada } from './tipos.js';

const [plataforma, arquivo, arquivoMapa] = process.argv.slice(2);
if (!plataforma || !arquivo) {
  console.error('uso: tsx src/testar-mapa.ts <atacadao|vtex|json> <arquivo.json> [mapa.json | seller]');
  process.exit(1);
}
const json = JSON.parse(readFileSync(arquivo, 'utf8'));

let ofertas: OfertaColetada[];
if (plataforma === 'atacadao') {
  // vitrine (ProductsQuery: data.search.products.edges) ou BrowserProductQuery ({ data: { product } }, ou lista delas);
  // 3º argumento = seller
  const seller = arquivoMapa ?? 'atacadaobr343';
  const nos: (FsProduct | undefined)[] = json.data?.search
    ? (json.data.search.products?.edges ?? []).map((e: { node: FsProduct }) => e.node)
    : (Array.isArray(json) ? json : [json]).map((r: { data?: { product?: FsProduct } }) => r.data?.product);
  ofertas = nos.map((p) => mapearProdutoAtacadao(p, seller)).filter((o): o is OfertaColetada => !!o);
} else if (plataforma === 'vtex') {
  const lista: VtexProduct[] = Array.isArray(json) ? json : [json];
  ofertas = lista.flatMap((p) => mapearVtex(p, {}));
} else {
  if (!arquivoMapa) throw new Error('para "json" passe também o arquivo do mapa');
  const mapa = JSON.parse(readFileSync(arquivoMapa, 'utf8')) as MapaCampos;
  ofertas = mapearPagina(json, mapa);
}

const linhas = ofertas.map(paraLinha);
console.table(
  linhas.map((l, i) =>
    l
      ? { id: l.id_externo_produto, gtin: l.gtin ?? l.codigo_interno, nome: l.nome.slice(0, 40), un: l.unidade,
          conteudo: l.conteudo_qtd != null ? `${l.conteudo_qtd} ${l.conteudo_un}` : '?',
          preco: l.preco, de: l.preco_lista, atacado: l.preco_atacado ? `${l.preco_atacado} (${l.qtd_min_atacado}+)` : '',
          limite: l.limite_maximo_unidades, promo_ate: l.promo_ate?.slice(0, 10) ?? '', so_site: l.so_site, disp: l.disponivel }
      : { id: ofertas[i].idExternoProduto, nome: 'DESCARTADO (sem preço/nome válido)' },
  ),
);
console.log(`${linhas.filter(Boolean).length} de ${ofertas.length} itens prontos para o banco`);
