/**
 * Coleta de verdade (internet), SEM banco: roda o adaptador de uma filial e mostra
 * o que seria gravado. Bom para validar um seller/loja novo antes de cadastrar.
 *
 *   npm run testar-fonte -- atacadao atacadaobr343 "arroz tipo 1 5kg" "feijao carioca 1kg"
 *   npm run testar-fonte -- super-adega <X-IB-Store-Id> 6824c4a687820670c37dc721
 *
 * Opcional: SAIDA=arquivo.json grava as linhas; POR_TERMO=3 limita produtos por termo (Atacadão).
 */
import { writeFileSync } from 'node:fs';
import { criarFonte } from './fontes/index.js';
import { paraLinha } from './normalizar.js';
import type { Alvo, ConfigColeta, LinhaPreco } from './tipos.js';

const [rede, loja, ...consultas] = process.argv.slice(2);
if (!rede || !loja || !consultas.length) {
  console.error('uso: npm run testar-fonte -- <atacadao|super-adega> <id_externo_loja> <termo ou departamento>...');
  process.exit(1);
}

const configs: Record<string, { plataforma: string; config: ConfigColeta }> = {
  atacadao: {
    plataforma: 'faststore',
    config: {
      baseUrl: 'https://www.atacadao.com.br', salesChannel: '1', consultas,
      intervaloMs: 5000, maxProdutosPorTermo: Number(process.env.POR_TERMO ?? 3),
    },
  },
  'super-adega': {
    plataforma: 'json',
    config: {
      baseUrl: 'https://api.ibecom.com.br', consultas, intervaloMs: 3000, tamanhoPagina: 20,
      urlBusca: 'https://api.ibecom.com.br/api_ecommerce/v5/recommendations/departments/{consulta}?N={tamanho}',
      headers: { 'X-IB-Store-Id': '{loja}' },
      mapa: {
        lista: 'data', id: 'id', nome: 'name', preco: 'min_price_valid', precoLista: 'price_config.price',
        marca: 'brand', limite: 'stock.max_purchase_quantity', disponivel: 'stock.has_available_stock',
        promoAte: 'price_config.price_discount.end_date', soSite: 'price_config.price_discount.exclusive_for_ecommerce', url: 'slug',
      },
    },
  },
};
const c = configs[rede];
if (!c) throw new Error(`rede desconhecida: ${rede}`);

const alvo: Alvo = {
  configId: 'teste', redeId: 'teste', redeSlug: rede, plataforma: c.plataforma,
  idExternoLoja: loja, lojaIds: [], nomeLojas: loja, config: c.config,
};
const fonte = criarFonte(alvo);
await fonte.preparar?.();

const linhas: LinhaPreco[] = [];
const t0 = Date.now();
for (const q of consultas) {
  const pagina = await fonte.coletarPagina(q, 0);
  const ls = pagina.ofertas.map(paraLinha).filter((l): l is LinhaPreco => !!l);
  console.log(`\n"${q}": ${ls.length} produto(s) com preço nesta loja`);
  console.table(ls.map((l) => ({
    id: l.id_externo_produto, ean: l.gtin ?? '-', nome: l.nome.slice(0, 38),
    conteudo: l.conteudo_qtd != null ? `${l.conteudo_qtd} ${l.conteudo_un}` : '?',
    preco: l.preco, atacado: l.preco_atacado ? `${l.preco_atacado} (${l.qtd_min_atacado}+)` : '',
    limite: l.limite_maximo_unidades ?? '', so_site: l.so_site, disp: l.disponivel,
  })));
  linhas.push(...ls);
}
console.log(`\n${linhas.length} linha(s) em ${Math.round((Date.now() - t0) / 1000)} s`);
if (process.env.SAIDA) writeFileSync(process.env.SAIDA, JSON.stringify(linhas, null, 1));
