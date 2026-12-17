// SQL 013/014: a rede "Sendas Distribuidora S/A" criada por uma nota antiga vira o Assaí.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { criarBanco, PASTA_SQL } from '../dev/banco.mjs';

const sql = (f) => readFileSync(`${PASTA_SQL}/${f}`, 'utf8');

test('rede criada por nota antiga: lojas e produtos_rede passam para o Assaí, a loja ganha o nome certo e a rede some', async () => {
  const db = await criarBanco();
  const q = async (s, p) => (await db.query(s, p)).rows;
  // como ficava antes do 013: rede pela razão social e loja "Sendas ... Ceilandia" com o CNPJ da nota
  await q(`delete from lojas where cnpj = '06057223032022'`);
  const [{ id: velha }] = await q(`insert into redes (slug, nome, plataforma) values ('sendas-distribuidora-s-a', 'Sendas Distribuidora S/A', 'manual') returning id`);
  const [{ id: loja }] = await q(`insert into lojas (rede_id, id_externo_loja, nome, cnpj) values ($1, 'nfce-06057223032022', 'Sendas Distribuidora S/A Ceilandia', '06057223032022') returning id`, [velha]);
  const [{ id: prod }] = await q(`insert into produtos (gtin, nome) values ('07891021006125', 'CAFE MELIT TRAD 500G') returning id`);
  await q(`insert into produtos_rede (rede_id, id_externo_produto, produto_id, nome_na_rede) values ($1, 'nfce:10576', $2, 'CAFE MELIT TRAD 500G')`, [velha, prod]);
  await q(`insert into precos (loja_id, produto_id, fonte, preco_atual) values ($1, $2, 'nfce', 23.9)`, [loja, prod]);

  await db.exec(sql('013_rede_cnpj_raiz.sql'));
  await db.exec(sql('014_lojas_piloto_2.sql'));

  assert.equal((await q(`select count(*)::int as n from redes where slug = 'sendas-distribuidora-s-a'`))[0].n, 0);
  const [l] = await q(`select l.id, l.nome, r.slug from lojas l join redes r on r.id = l.rede_id where l.cnpj = '06057223032022'`);
  assert.deepEqual(l, { id: loja, nome: 'Assaí Ceilândia', slug: 'assai' }); // a mesma loja (os preços continuam nela)
  assert.equal((await q(`select count(*)::int as n from lojas where nome = 'Assaí Ceilândia'`))[0].n, 1);
  assert.deepEqual(await q(`select r.slug, pr.id_externo_produto from produtos_rede pr join redes r on r.id = pr.rede_id where pr.produto_id = $1`, [prod]),
    [{ slug: 'assai', id_externo_produto: 'nfce:10576' }]);
  assert.equal((await q(`select count(*)::int as n from precos where loja_id = $1`, [loja]))[0].n, 1);
});
