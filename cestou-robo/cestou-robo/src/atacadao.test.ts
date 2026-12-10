import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import { canalAtacadao, combinaComTermo, eanDaDescricao, mapearProdutoAtacadao, urlProdutoAtacadao, type FsProduct } from './fontes/atacadao.js';
import { mapearPagina } from './fontes/jsonConfiguravel.js';
import { paraLinha } from './normalizar.js';
import type { MapaCampos } from './tipos.js';

test('channel do Atacadão: regionId = base64("SW#<seller>")', () => {
  const c = JSON.parse(canalAtacadao('atacadaobr343'));
  assert.deepEqual(c, { salesChannel: '1', seller: 'atacadaobr343', regionId: 'U1cjYXRhY2FkYW9icjM0Mw==' });
});

test('URL da BrowserProductQuery igual à capturada no Network', () => {
  const capturada = 'https://www.atacadao.com.br/api/graphql?operationName=BrowserProductQuery&variables=%7B%22locator%22%3A%5B%7B%22key%22%3A%22channel%22%2C%22value%22%3A%22%7B%5C%22salesChannel%5C%22%3A%5C%221%5C%22%2C%5C%22seller%5C%22%3A%5C%22atacadaobr343%5C%22%2C%5C%22regionId%5C%22%3A%5C%22U1cjYXRhY2FkYW9icjM0Mw%3D%3D%5C%22%7D%22%7D%2C%7B%22key%22%3A%22id%22%2C%22value%22%3A%2212476%22%7D%2C%7B%22key%22%3A%22locale%22%2C%22value%22%3A%22pt-BR%22%7D%5D%7D';
  const gerada = urlProdutoAtacadao('https://www.atacadao.com.br', '12476', 'atacadaobr343');
  const vars = (u: string) => JSON.parse(new URL(u).searchParams.get('variables')!);
  assert.deepEqual(vars(gerada), vars(capturada));
});

const heineken: FsProduct = {
  id: '12476', sku: '12476', name: 'Cerveja Heineken 330ml', gtin: '54352907', brand: { name: 'Heineken' },
  offers: { highPrice: 7.29, lowPrice: 6.99, precoExclusivoEcom: false, offers: [
    { availability: 'available', price: 7.29, listPrice: 7.29, minQuantity: 1, seller: { identifier: 'atacadaobr343' } },
    { availability: 'available', price: 6.99, listPrice: 6.99, minQuantity: 6, seller: { identifier: 'atacadaobr343' } },
  ] },
  measurementUnit: 'un', unitMultiplier: 1,
};

test('Atacadão: unitário + atacado (lev. 6+)', () => {
  const o = mapearProdutoAtacadao(heineken, 'atacadaobr343')!;
  assert.equal(o.preco, 7.29);
  assert.equal(o.precoAtacado, 6.99);
  assert.equal(o.qtdMinAtacado, 6);
  assert.equal(o.soSite, false);
  assert.equal(o.marca, 'Heineken');
});

test('Atacadão: outra filial / sem oferta -> descartado; exclusivo e-commerce; por kg', () => {
  assert.equal(mapearProdutoAtacadao(heineken, 'atacadaobr999'), null);
  const exc = mapearProdutoAtacadao({ ...heineken, offers: { ...heineken.offers, precoExclusivoEcom: true } }, 'atacadaobr343')!;
  assert.equal(exc.soSite, true);
  const kg = mapearProdutoAtacadao({ ...heineken, name: 'Tomate', measurementUnit: 'kg', unitMultiplier: 0.5,
    offers: { offers: [{ price: 3.5, minQuantity: 1, seller: { identifier: 'x' } }] } }, 'x')!;
  assert.equal(kg.porPeso, true);
  assert.equal(kg.precoAtacado, null);
});

// Resposta real da BrowserProductQuery (sku 41986, seller atacadaobr295, 10/12/2026):
// price 6.49 com measurementUnit "kg" e unitMultiplier 0.15. O preço JÁ É por kg; o 0,15 é só o
// passo de quantidade (~1 banana). Dividir dava R$ 43,27/kg (e R$ 72,67/kg no canal padrão do site).
test('Atacadão: item por peso usa o preço por kg como vem (não divide pelo unitMultiplier)', () => {
  const banana = mapearProdutoAtacadao({
    id: '41986', sku: '41986', name: 'Banana Prata Quilo', measurementUnit: 'kg', unitMultiplier: 0.15,
    offers: { offers: [{ price: 6.49, listPrice: 6.49, minQuantity: 1, seller: { identifier: 'atacadaobr295' } }] },
  } as FsProduct, 'atacadaobr295')!;
  assert.equal(banana.porPeso, true);
  assert.equal(banana.preco, 6.49);
  assert.equal(banana.precoLista, 6.49);
});

test('JSON real salvo do Atacadão (se existir em exemplos/)', { skip: !existsSync('exemplos/atacadao-produto.json') }, () => {
  const r = JSON.parse(readFileSync('exemplos/atacadao-produto.json', 'utf8'));
  const o = mapearProdutoAtacadao(r.data.product, 'atacadaobr343')!;
  assert.equal(o.nome, 'Cerveja Heineken 330ml');
  assert.ok(o.preco > 0);
});

test('Super Adega (Ibecom): mapa com a estrutura informada', () => {
  const mapa = JSON.parse(readFileSync('exemplos/super-adega.mapa.json', 'utf8')) as MapaCampos;
  const json = { data: [{
    id: '66a1', name: 'Arroz Camil Tipo 1 5kg', slug: 'arroz-camil-tipo-1-5kg', brand: { name: 'Camil' },
    price_config: { price: 29.9, price_discount: { promo_price: 24.99, end_date: '2026-12-15T23:59:59-03:00', exclusive_for_ecommerce: false } },
    min_price_valid: 24.99, stock: { has_available_stock: true, max_purchase_quantity: 12 },
  }] };
  const [o] = mapearPagina(json, mapa);
  assert.equal(o.preco, 24.99);
  assert.equal(o.precoLista, 29.9);
  assert.equal(o.limiteMaximoUnidades, 12);
  assert.equal(o.promoAte, '2026-12-15T23:59:59-03:00');
  assert.equal(o.soSite, false);
  assert.equal(o.marca, 'Camil');
  assert.equal(o.disponivel, true);
});

test('filtro de relevância da descoberta', () => {
  assert.equal(combinaComTermo('arroz tipo 1 5kg', 'Arroz Camil Tipo 1 5 kg'), true);
  assert.equal(combinaComTermo('arroz tipo 1 5kg', 'Arroz Bulnez Agulhinha Tipo 1 1kg'), false);
  assert.equal(combinaComTermo('feijao carioca 1kg', 'Feijão Carioca Bulnez Tipo 1 1kg'), true);
  assert.equal(combinaComTermo('oleo de soja 900ml', 'Óleo de Soja Liza 900ml'), true);
  assert.equal(combinaComTermo('agua mineral 1,5l', 'Água Mineral Crystal 1,5L'), true);
  assert.equal(combinaComTermo('tomate', 'Molho de Tomate Pomarola'), false);
  assert.equal(combinaComTermo('tomate', 'Tomate Italiano kg'), true);
  assert.equal(combinaComTermo('feijao carioca 1kg', 'Feijão Preto Bulnez Tipo 1 1kg'), false);
  assert.equal(combinaComTermo('leite integral 1l', 'Leite UHT Integral Italac 1L'), true);
  assert.equal(combinaComTermo('cafe po 500g', 'Café Torrado e Moído Pilão 500g'), true);
});

test('Atacadão: EAN oficial vem da descrição HTML, não do gtin interno', () => {
  assert.equal(eanDaDescricao('<ul><li> EAN: 5601216120152 </li></ul>'), '5601216120152');
  assert.equal(eanDaDescricao('<p>Cerveja pilsen 330ml</p>'), null);
  const o = mapearProdutoAtacadao({
    id: '1', sku: '1', name: 'Vinho X 750ml', gtin: '54352907',
    description: '<div><li> EAN: 5601216120152 </li></div>',
    offers: { offers: [{ price: 30, minQuantity: 1, seller: { identifier: 'atacadaobr295' } }] },
  } as FsProduct, 'atacadaobr295');
  assert.equal(o?.gtinBruto, '5601216120152');
});

test('Atacadão: imagem (image[0].url) e categoria (penúltimo nível do breadcrumb) vão para a oferta e a linha', () => {
  const o = mapearProdutoAtacadao({
    ...heineken,
    image: [{ url: 'https://atacadaobr.vtexassets.com/arquivos/ids/2250293/g.jpg.png?v=1', alternateName: '' }],
    breadcrumbList: { itemListElement: [
      { item: '/bebidas/', name: 'Bebidas', position: 1 },
      { item: '/bebidas/cervejas/cerveja-pilsen/', name: 'Cerveja pilsen', position: 2 },
      { item: '/cerveja-heineken-330ml/p', name: 'Cerveja Heineken 330ml', position: 3 },
    ] },
  } as FsProduct, 'atacadaobr343')!;
  assert.equal(o.imagemUrl, 'https://atacadaobr.vtexassets.com/arquivos/ids/2250293/g.jpg.png?v=1');
  assert.equal(o.categoria, 'Cerveja pilsen');
  assert.equal(paraLinha(o)?.imagem_url, o.imagemUrl);
  // sem imagem -> null (não string vazia)
  assert.equal(mapearProdutoAtacadao({ ...heineken, image: [] } as FsProduct, 'atacadaobr343')!.imagemUrl, null);
});

test('Atacadão: só oferta de 6+ (sem unitário) -> soAtacado, fora do ranking unitário', () => {
  const butui: FsProduct = {
    id: '13715', sku: '13715', name: 'Arroz Butuí Agulhinha - Tipo 1 5kg',
    offers: { offers: [{ availability: 'available', price: 21.99, listPrice: 21.99, minQuantity: 6, seller: { identifier: 'atacadaobr232' } }] },
  };
  const o = mapearProdutoAtacadao(butui, 'atacadaobr232')!;
  assert.equal(o.soAtacado, true);
  assert.equal(o.preco, 21.99);
  assert.equal(o.precoAtacado, 21.99);
  assert.equal(o.qtdMinAtacado, 6);
  assert.equal(paraLinha(o).so_atacado, true);

  // Com unitário, nada muda
  const h = mapearProdutoAtacadao(heineken, 'atacadaobr343')!;
  assert.equal(h.soAtacado, false);
  assert.equal(paraLinha(h).so_atacado, false);
});
