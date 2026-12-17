// SQL 016: coordenadas das 9 lojas do 014, pegas no Google Maps e conferidas (coord_origem = 'manual').
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { criarBanco, PASTA_SQL } from '../dev/banco.mjs';

const SQL_016 = readFileSync(`${PASTA_SQL}/016_coord_lojas_piloto_2.sql`, 'utf8');
const NOVE = `('assai','dia-a-dia','ultrabox','tatico')`;
const lojas = (q) => q(`select l.nome, l.lat::float8 as lat, l.lng::float8 as lng, l.coord_origem, l.cep
                          from lojas l join redes r on r.id = l.rede_id where r.slug in ${NOVE} order by l.nome`);

test('as 9 lojas ganham lat/lng conferidas, manual; o CEP do Assaí continua o da nota', async () => {
  const db = await criarBanco();
  const q = async (s, p) => (await db.query(s, p)).rows;
  const l = await lojas(q);
  assert.equal(l.length, 9);
  assert.ok(l.every((x) => x.lat != null && x.lng != null && x.coord_origem === 'manual'), JSON.stringify(l));
  assert.deepEqual(l.find((x) => x.nome === 'Assaí Ceilândia'), { nome: 'Assaí Ceilândia', lat: -15.820891, lng: -48.101069, coord_origem: 'manual', cep: '72215010' });
  assert.deepEqual(l.find((x) => x.nome === 'Tático Águas Lindas II'), { nome: 'Tático Águas Lindas II', lat: -15.735237, lng: -48.286521, coord_origem: 'manual', cep: null });

  // nenhuma a menos de 50 m de outra loja
  const [{ n }] = await q(`select count(*)::int as n from lojas a join lojas b on a.id < b.id
     where a.lat is not null and b.lat is not null
       and 2 * 6371000 * asin(sqrt(power(sin(radians(b.lat - a.lat) / 2), 2)
             + cos(radians(a.lat)) * cos(radians(b.lat)) * power(sin(radians(b.lng - a.lng) / 2), 2))) < 50`);
  assert.equal(n, 0);
});

test('pode rodar de novo; coordenada já manual não é sobrescrita; a do geocoder é', async () => {
  const db = await criarBanco();
  const q = async (s, p) => (await db.query(s, p)).rows;
  await q(`update lojas set lat = -15.8, lng = -48.1 where nome = 'Tático Ceilândia'`);                         // corrigida à mão depois
  await q(`update lojas set lat = -15.821911, lng = -48.100547, coord_origem = 'geocoder' where nome = 'Dia a Dia Ceilândia QNM 11'`); // centro da quadra
  const antes = await lojas(q);
  await db.exec(SQL_016);
  const depois = await lojas(q);
  assert.deepEqual(depois.find((x) => x.nome === 'Tático Ceilândia'), { ...antes.find((x) => x.nome === 'Tático Ceilândia'), lat: -15.8, lng: -48.1 });
  assert.deepEqual(depois.find((x) => x.nome === 'Dia a Dia Ceilândia QNM 11'),
    { nome: 'Dia a Dia Ceilândia QNM 11', lat: -15.820518, lng: -48.102123, coord_origem: 'manual', cep: '72215110' });
  await db.exec(SQL_016);
  assert.deepEqual(await lojas(q), depois);
});

test('coordenada fora da cidade aborta, dizendo qual loja, e nada é gravado', async () => {
  const db = await criarBanco({});
  const q = async (s, p) => (await db.query(s, p)).rows;
  await q(`update lojas set lat = null, lng = null, coord_origem = null where rede_id in (select id from redes where slug in ${NOVE})`);
  // Ultrabox Águas Lindas com a lng de Ceilândia (erro de cópia)
  const errado = SQL_016.replace('-15.755002, -48.255472', '-15.755002, -48.110483');
  assert.notEqual(errado, SQL_016);
  await assert.rejects(db.exec(errado), /Ultrabox Águas Lindas/);
  const [{ n }] = await q(`select count(*)::int as n from lojas where lat is not null and rede_id in (select id from redes where slug in ${NOVE})`);
  assert.equal(n, 0);
});
