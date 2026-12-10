import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { montarConsultas } from './coletor.js';
import { criarFonteAtacadao, departamentoDaPrateleira, PRATELEIRAS, urlVitrineAtacadao } from './fontes/atacadao.js';
import type { Alvo, Fonte } from './tipos.js';

const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });

const alvo = (idExternoLoja: string, config: Partial<Alvo['config']> = {}): Alvo => ({
  configId: 't', redeId: 'r', redeSlug: 'atacadao', plataforma: 'faststore', idExternoLoja, lojaIds: ['l1'],
  nomeLojas: 'Teste', config: { baseUrl: 'https://www.atacadao.com.br', consultas: [], intervaloMs: 0, ...config },
});

test('prateleiras oficiais: 6 departamentos, caminhos únicos começando por "/"', () => {
  assert.deepEqual(Object.keys(PRATELEIRAS), ['Grãos', 'Mercearia', 'Laticínios', 'Carnes e Ovos', 'Limpeza', 'Higiene']);
  const todas = Object.values(PRATELEIRAS).flat();
  assert.equal(todas.length, 39);
  assert.equal(new Set(todas).size, todas.length);
  for (const c of todas) assert.match(c, /^\/[a-z-]+\/[a-z-]+\/[a-z-]+$/);
});

test('departamento pela prateleira (com ou sem barra no fim); fora da lista -> null', () => {
  assert.equal(departamentoDaPrateleira('/mercearia/graos/feijao'), 'Grãos');
  assert.equal(departamentoDaPrateleira('/mercearia/graos/feijao/'), 'Grãos');
  assert.equal(departamentoDaPrateleira('/hortifruti/ovos/ovo-branco'), 'Carnes e Ovos');
  assert.equal(departamentoDaPrateleira('/higiene-e-perfumaria/desodorantes/aerossol/'), 'Higiene');
  assert.equal(departamentoDaPrateleira('/bebidas/cervejas/cerveja-pilsen/'), null);
  assert.equal(departamentoDaPrateleira(undefined), null);
});

test('URL da vitrine (ProductsQuery): categorias da prateleira + channel da filial + página', () => {
  const u = new URL(urlVitrineAtacadao('https://www.atacadao.com.br', '/mercearia/graos/feijao', 'atacadaobr232', '2', 50, 100));
  assert.equal(u.pathname, '/api/graphql');
  assert.equal(u.searchParams.get('operationName'), 'ProductsQuery');
  const v = JSON.parse(u.searchParams.get('variables')!);
  assert.equal(v.first, 50);
  assert.equal(v.after, '100');
  assert.equal(v.term, '');
  assert.deepEqual(v.selectedFacets.slice(0, 3), [
    { key: 'category-1', value: 'mercearia' }, { key: 'category-2', value: 'graos' }, { key: 'category-3', value: 'feijao' },
  ]);
  assert.deepEqual(JSON.parse(v.selectedFacets[3].value), { salesChannel: '2', seller: 'atacadaobr232', regionId: 'U1cjYXRhY2FkYW9icjIzMg==' });
  assert.deepEqual(v.selectedFacets[4], { key: 'locale', value: 'pt-BR' });
});

test('coleta por prateleira: 1 chamada traz a página inteira já com o preço da filial (resposta real salva)', async () => {
  const real = readFileSync('exemplos/atacadao-vitrine.json', 'utf8'); // feijão, seller 14, first=3 (16 no total)
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response(real, { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const fonte = criarFonteAtacadao(alvo('atacadaobr14'));
  const p = await fonte.coletarPagina('/mercearia/graos/feijao', 0);
  assert.equal(urls.length, 1);
  assert.match(urls[0]!, /operationName=ProductsQuery/);
  assert.equal(p.ofertas.length, 3);
  const [kicaldo, , daCasa] = p.ofertas;
  assert.equal(kicaldo!.nome, 'Feijão Carioca Kicaldo Tipo 1 1kg');
  assert.equal(kicaldo!.idExternoProduto, '9925');
  assert.equal(kicaldo!.preco, 7.99);
  assert.equal(kicaldo!.categoria, 'Grãos');
  assert.match(kicaldo!.imagemUrl!, /^https:\/\/atacadaobr\.vtexassets\.com\//);
  assert.equal(kicaldo!.gtinBruto, null); // o "gtin" da vitrine é código interno, não EAN
  assert.equal(daCasa!.precoAtacado, 6.45);
  assert.equal(daCasa!.qtdMinAtacado, 10);
  assert.equal(p.temMais, true); // 16 no total, página de 50 trouxe 3: a resposta salva é recorte
});

test('coleta por prateleira: última página encerra; filial sem o produto fica de fora', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ data: { search: { products: {
    pageInfo: { totalCount: 51 },
    edges: [
      { node: { id: '1', sku: '1', name: 'Arroz Butuí 5kg', offers: { offers: [{ price: 21.99, minQuantity: 6, seller: { identifier: 'atacadaobr232' } }] } } },
      { node: { id: '2', sku: '2', name: 'Arroz Outro 5kg', offers: { offers: [] } } },
    ],
  } } } }), { status: 200 })) as typeof fetch;

  const fonte = criarFonteAtacadao(alvo('atacadaobr232', { salesChannel: '2' }));
  const p = await fonte.coletarPagina('/mercearia/graos/arroz-branco', 1); // itens 50..100 de 51
  assert.equal(p.temMais, false);
  assert.deepEqual(p.ofertas.map((o) => o.nome), ['Arroz Butuí 5kg']);
  assert.equal(p.ofertas[0]!.soAtacado, true); // regra do 009 continua: só 6+ fica fora do ranking unitário
});

test('consultas do alvo: as da config, ou as prateleiras padrão da fonte quando a config não lista nenhuma', () => {
  const fonte: Fonte = { coletarPagina: async () => ({ ofertas: [], temMais: false }), consultasPadrao: ['/a/b/c', '/d/e/f'] };
  assert.deepEqual(montarConsultas(alvo('x'), fonte).map((c) => c.termo), ['/a/b/c', '/d/e/f']);
  assert.deepEqual(montarConsultas(alvo('x', { consultas: ['/g/h/i'], maxPaginas: 3 }), fonte), [{ termo: '/g/h/i', maxPaginas: 3 }]);
  assert.equal(criarFonteAtacadao(alvo('x')).consultasPadrao!.length, 39);
});
