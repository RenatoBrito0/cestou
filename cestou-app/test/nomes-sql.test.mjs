// SQL 015: a busca acha o produto pelos nomes que ele tem nas redes (nota antes do robô).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { criarBanco } from '../dev/banco.mjs';

const NOTA = JSON.parse(readFileSync(new URL('../../cestou-robo/cestou-robo/exemplos/nfce-df.nota.json', import.meta.url), 'utf8'));
const ontem = new Date(Date.now() - 86400000).toISOString();
const LAT = -15.84, LNG = -48.10;

let db, rede, loja;
const q = async (sql, p) => (await db.query(sql, p)).rows;
/** Uma chamada da coleta do robô (cestou_registrar_coleta, a mesma do src/db.ts). */
const coleta = (itens) => q('select * from cestou_registrar_coleta($1, $2::uuid[], $3::jsonb, 0.5)', [rede, [loja], JSON.stringify(itens)]);
const buscar = async (t) => (await q('select nome from cestou_buscar($1, $2, $3, 10)', [t, LAT, LNG])).map((r) => r.nome);

before(async () => {
  db = await criarBanco();
  [{ id: rede }] = await q(`insert into redes (slug, nome, plataforma) values ('atacadao', 'Atacadão', 'faststore') returning id`);
  [{ id: loja }] = await q(`insert into lojas (rede_id, id_externo_loja, nome, lat, lng) values ($1, 'atacadaobr14', 'Atacadão Taguatinga', $2, $3) returning id`, [rede, LAT, LNG]);
});

test('nota com "CAFE MELIT TRAD 500G" e depois a coleta do Atacadão com o mesmo EAN: "cafe melitta" acha o produto', async () => {
  await q('select cestou_registrar_nfce($1::jsonb, true, null)', [JSON.stringify({ ...NOTA, emitida_em: ontem })]);
  const [{ id }] = await q(`select id from produtos where gtin = '07891021006125'`);
  assert.deepEqual(await buscar('cafe melitta'), []); // antes do robô: só o nome abreviado da nota

  await coleta([{ id_externo_produto: '9001', gtin: '07891021006125', nome: 'Café Melitta Tradicional 500g', preco: 22.9 }]);
  const [p] = await q('select nome, nomes_extra from produtos where id = $1', [id]);
  assert.deepEqual(p, { nome: 'Café Melitta Tradicional 500g', nomes_extra: 'CAFE MELIT TRAD 500G' });
  assert.deepEqual(await buscar('cafe melitta'), ['Café Melitta Tradicional 500g']);
  assert.deepEqual(await buscar('melit trad'), ['Café Melitta Tradicional 500g']); // o nome da nota continua achando
});

test('nome que o site muda depois: o produto mantém o nome e o novo entra em nomes_extra (a busca acha os dois)', async () => {
  const nissin = async () => (await q(`select nome, nomes_extra from produtos where gtin = '07891079013847'`))[0];
  await coleta([{ id_externo_produto: '9002', gtin: '07891079013847', nome: 'Macarrão Instantâneo Nissin UFO Carne 97g', preco: 9.9 }]);
  assert.deepEqual(await nissin(), { nome: 'Macarrão Instantâneo Nissin UFO Carne 97g', nomes_extra: 'NISSIN UFO 97G CAR' });
  await coleta([{ id_externo_produto: '9002', gtin: '07891079013847', nome: 'Nissin UFO Yakisoba Carne 97g', preco: 9.9 }]);
  const n = await nissin();
  assert.equal(n.nome, 'Macarrão Instantâneo Nissin UFO Carne 97g');
  assert.match(n.nomes_extra, /NISSIN UFO 97G CAR/);
  assert.match(n.nomes_extra, /Nissin UFO Yakisoba Carne 97g/);
  assert.deepEqual(await buscar('yakisoba'), ['Macarrão Instantâneo Nissin UFO Carne 97g']);
});

test('coleta repetida de 3.000 itens: o gatilho não roda e o tempo fica igual com e sem ele', async (t) => {
  const itens = Array.from({ length: 3000 }, (_, i) => ({
    id_externo_produto: `p${i}`, codigo_interno: `CST-TESTE-${i}`, nome: `Produto de teste ${i} 1kg`, preco: 10 + (i % 50),
  }));
  await coleta(itens); // 1ª vez: cria produtos e produtos_rede

  // Quantas vezes o gatilho rodou numa coleta repetida (mesmos nomes): tem de ser zero
  await db.exec(`begin; set local track_functions = 'all';`);
  await coleta(itens);
  const [{ n }] = await q(`select coalesce(pg_stat_get_xact_function_calls('cestou_produtos_rede_nomes'::regproc), 0)::int as n`);
  await db.exec('commit');
  assert.equal(n, 0);

  const medir = async () => { const t0 = performance.now(); await coleta(itens); return performance.now() - t0; };
  const mediana = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const com = [], sem = [];
  for (let i = 0; i < 3; i++) {
    com.push(await medir());
    await db.exec('alter table produtos_rede disable trigger produtos_rede_nomes_ins, disable trigger produtos_rede_nomes_upd');
    sem.push(await medir());
    await db.exec('alter table produtos_rede enable trigger produtos_rede_nomes_ins, enable trigger produtos_rede_nomes_upd');
  }
  t.diagnostic(`coleta repetida de 3.000 itens: com gatilho ${mediana(com).toFixed(0)} ms, sem gatilho ${mediana(sem).toFixed(0)} ms`);
  // A garantia é o zero acima; o tempo só pega um gatilho caro por engano. Margem larga: a suíte roda
  // os arquivos em paralelo e a máquina ocupada mexe na medida.
  assert.ok(mediana(com) < mediana(sem) * 1.5 + 100, `com ${mediana(com)} ms x sem ${mediana(sem)} ms`);
});

test('o 015 pode rodar de novo sem refazer a coluna nem perder os nomes', async () => {
  const antes = await q(`select id, nome, nomes_extra, nome_busca from produtos where gtin = '07891021006125'`);
  await db.exec(readFileSync(new URL('../../cestou-robo/cestou-robo/sql/015_nomes_busca.sql', import.meta.url), 'utf8'));
  assert.deepEqual(await q(`select id, nome, nomes_extra, nome_busca from produtos where gtin = '07891021006125'`), antes);
  assert.ok(antes[0].nome_busca.includes('melit trad'));
});
