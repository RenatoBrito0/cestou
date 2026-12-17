// cestou_lojas_perto (SQL 010): o sinal "N preços atualizados hoje no seu raio" do Início.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarBanco } from '../dev/banco.mjs';

test('precos_hoje conta só os preços vigentes de hoje (horário de Brasília), fora os só do site', async () => {
  const db = await criarBanco();
  const q = async (sql, p) => (await db.query(sql, p)).rows;
  const [{ id: rede }] = await q(`insert into redes (slug, nome, plataforma) values ('teste', 'Mercado Teste', 'manual') returning id`);
  const [{ id: loja }] = await q(`insert into lojas (rede_id, id_externo_loja, nome, lat, lng) values ($1, 't1', 'Mercado Teste Ceilândia', -15.84, -48.10) returning id`, [rede]);
  const prods = await q(`insert into produtos (codigo_interno, nome) select 'T' || g, 'Produto ' || g from generate_series(1, 4) g returning id`);
  const inicioHoje = `date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'`;
  await q(`insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em, so_site) values
     ($1, $2, 'manual', 5, ${inicioHoje} + interval '1 minute', false),
     ($1, $3, 'manual', 6, ${inicioHoje} + interval '1 minute', false),
     ($1, $4, 'site',   7, ${inicioHoje} + interval '1 minute', true),
     ($1, $5, 'manual', 8, ${inicioHoje} - interval '1 minute', false)`, [loja, ...prods.map((p) => p.id)]);
  const [m] = await q('select precos, precos_hoje from cestou_lojas_perto(-15.84, -48.10, 5)');
  assert.deepEqual(m, { precos: 3, precos_hoje: 2 });
});
