import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { reconferirIds } from './coletor.js';
import { criarFonteAtacadao } from './fontes/atacadao.js';
import { Bloqueado } from './http.js';
import type { Alvo, Fonte, OfertaColetada } from './tipos.js';

const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });

const alvoAtacadao: Alvo = {
  configId: 't', redeId: 'r', redeSlug: 'atacadao', plataforma: 'faststore', idExternoLoja: 'atacadaobr295',
  lojaIds: ['l1'], nomeLojas: 'Teste', config: { intervaloMs: 0 },
};

test('Atacadão reconferir: 1 chamada GraphQL pelo sku, sem busca, preço do seller da filial', async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ data: { product: {
      id: '13743', sku: '13743', name: 'Arroz Branco Camil Tipo 1 5kg', measurementUnit: 'un', unitMultiplier: 1,
      offers: { offers: [{ price: 26.9, minQuantity: 1, seller: { identifier: 'atacadaobr295' } }] },
    } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const fonte = criarFonteAtacadao(alvoAtacadao);
  const o = await fonte.reconferirProduto!('13743');
  assert.equal(urls.length, 1);
  assert.match(urls[0]!, /operationName=BrowserProductQuery/);
  assert.match(decodeURIComponent(urls[0]!), /"id","value":"13743"/);
  assert.match(decodeURIComponent(urls[0]!), /atacadaobr295/);
  assert.equal(o?.preco, 26.9);
  assert.equal(o?.idExternoProduto, '13743');
});

test('Atacadão reconferir: produto que saiu da filial -> null', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ data: { product: null } }), { status: 200 })) as typeof fetch;
  assert.equal(await criarFonteAtacadao(alvoAtacadao).reconferirProduto!('999'), null);
});

const oferta = (id: string): OfertaColetada => ({
  idExternoProduto: id, sku: id, gtinBruto: null, nome: `Produto ${id}`, marca: null, categoria: null, porPeso: false,
  preco: 10, precoLista: null, precoAtacado: null, qtdMinAtacado: null, limiteMaximoUnidades: null,
  disponivel: true, url: null, promoAte: null, soSite: false,
});

test('reconferirIds: entrega as ofertas, pula null e conta consultas e erros', async () => {
  const fonte: Fonte = {
    coletarPagina: async () => ({ ofertas: [], temMais: false }),
    reconferirProduto: async (id) => {
      if (id === 'b') return null;
      if (id === 'c') throw new Error('HTTP 500');
      return oferta(id);
    },
  };
  const recebidas: string[] = [];
  const r = await reconferirIds(fonte, ['a', 'b', 'c', 'd'], async (o) => { recebidas.push(o.idExternoProduto); });
  assert.deepEqual(recebidas, ['a', 'd']);
  assert.equal(r.consultas, 4);
  assert.equal(r.erros, 1);
});

test('reconferirIds: bloqueio (403) interrompe na hora', async () => {
  let chamadas = 0;
  const fonte: Fonte = {
    coletarPagina: async () => ({ ofertas: [], temMais: false }),
    reconferirProduto: async () => { chamadas++; throw new Bloqueado(403, 'HTTP 403'); },
  };
  await assert.rejects(reconferirIds(fonte, ['a', 'b', 'c'], async () => {}), Bloqueado);
  assert.equal(chamadas, 1);
});

test('reconferirIds: 5 erros seguidos -> desiste', async () => {
  let chamadas = 0;
  const fonte: Fonte = {
    coletarPagina: async () => ({ ofertas: [], temMais: false }),
    reconferirProduto: async () => { chamadas++; throw new Error('timeout'); },
  };
  await assert.rejects(reconferirIds(fonte, Array.from({ length: 20 }, (_, i) => String(i)), async () => {}), /5 erros seguidos/);
  assert.equal(chamadas, 5);
});
