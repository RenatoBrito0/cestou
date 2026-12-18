// SQL 017: Primor Ceilândia (nota da "Bravo Comércio de Alimentos"), juntar loja/rede e revisão de loja nova da nota.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { criarBanco, PASTA_SQL } from '../dev/banco.mjs';

const SQL_017 = readFileSync(`${PASTA_SQL}/017_juntar_lojas_revisao.sql`, 'utf8');
const CNPJ_BRAVO = '53983913000131';
const PRIMOR = { lat: -15.832265, lng: -48.089958 };
const ontem = new Date(Date.now() - 86400000).toISOString();

/** Completa a chave de 43 dígitos com o dígito verificador (módulo 11). */
function comDv(c43) {
  assert.equal(c43.length, 43);
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(c43[i]) * peso;
  const resto = soma % 11;
  return c43 + (resto < 2 ? 0 : 11 - resto);
}
const chaveDe = (cnpj, nnf = '000150855') => comDv('532612' + cnpj + '65021' + nnf + '1' + '21129779');

// Como a nota do Primor chega da SEFAZ: só a razão social, sem nome fantasia
const notaBravo = (mudar = {}) => ({
  chave: chaveDe(CNPJ_BRAVO), uf: 'DF', cnpj: CNPJ_BRAVO, emitida_em: ontem,
  emitente: { cnpj: CNPJ_BRAVO, nome: null, razao_social: 'BRAVO COMERCIO DE ALIMENTOS LTDA', endereco: 'QD QNM 33 LOTE E 0',
    bairro: 'CEILANDIA SUL', cep: '72215335', municipio: 'BRASILIA', uf: 'DF' },
  itens: [
    { n: 1, descricao: 'CALDO FRANGO KG', ean: null, codigo_loja: '501', ncm: '16023220', por_peso: true, preco_pago: 29.9 },
    { n: 2, descricao: 'HAMBURGUER PRIMOR BA', ean: null, codigo_loja: '502', ncm: '16025000', por_peso: false, preco_pago: 18.9 },
    { n: 3, descricao: 'COCA COLA S/AC 2LT', ean: '7894900700015', codigo_loja: '503', ncm: '22021000', por_peso: false, preco_pago: 10.99 },
  ],
  ...mudar,
});

async function banco() {
  const db = await criarBanco();
  const q = async (s, p) => (await db.query(s, p)).rows;
  const registrar = async (n, verificada = true) =>
    (await q('select cestou_registrar_nfce($1::jsonb, $2, null) as r', [JSON.stringify(n), verificada]))[0].r;
  return { db, q, registrar };
}

/** Volta o Primor ao cadastro de antes do 017 (como está em produção) e tira o que o 017 ensinou. */
async function primorComoAntes(q, { endereco = 'QNL 16, Via LN 31 (Setor L Norte)', cep = null } = {}) {
  await q(`update lojas l set endereco = $1, cep = $2, cnpj = null, lat = -15.83208, lng = -48.08971
             from redes r where r.id = l.rede_id and r.slug = 'primor' and l.id_externo_loja = 'cei-01'`, [endereco, cep]);
  await q(`update redes set apelidos = '{}' where slug = 'primor'`);
  await q(`delete from rede_cnpj_raiz where raiz = '53983913'`);
}

const primor = async (q) => (await q(`
  select l.id, l.nome, l.endereco, l.cep, l.cnpj, l.lat::float8 as lat, l.lng::float8 as lng, l.coord_origem, r.slug as rede
    from lojas l join redes r on r.id = l.rede_id where r.slug = 'primor' and l.id_externo_loja = 'cei-01'`))[0];

test('nota da Bravo lida antes do 017: o 017 junta loja e rede ao Primor Ceilândia, com preços, produtos_rede e nota', async () => {
  const { q, registrar, db } = await banco();
  await primorComoAntes(q);
  // A nota cria a rede "Bravo..." e uma loja nova, como aconteceu em produção (com o 016 a função antiga fazia isso)
  await db.exec(readFileSync(`${PASTA_SQL}/013_rede_cnpj_raiz.sql`, 'utf8'));
  const r = await registrar(notaBravo());
  assert.equal(r.loja_nova, true);
  assert.equal(r.rede, 'Bravo Comercio De Alimentos Ltda');
  const { id: cei01 } = await primor(q);
  // Um preço de nota mais velho do mesmo produto já no Primor (conflito: fica o mais recente, o da Bravo)
  const [{ id: coca }] = await q(`select id from produtos where gtin = '07894900700015'`);
  await q(`insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em) values ($1, $2, 'nfce', 9.99, now() - interval '5 days')`, [cei01, coca]);

  await db.exec(SQL_017);

  assert.equal((await q(`select count(*)::int as n from redes where slug like 'bravo%'`))[0].n, 0);
  assert.equal((await q(`select count(*)::int as n from lojas where nome like 'Bravo%'`))[0].n, 0);
  const p = await primor(q);
  assert.deepEqual({ ...p, id: undefined }, {
    id: undefined, nome: 'Primor Ceilândia', endereco: 'QNM 33, Área Especial E, Parte B, Ceilândia Sul', cep: '72215335',
    cnpj: CNPJ_BRAVO, lat: PRIMOR.lat, lng: PRIMOR.lng, coord_origem: 'manual', rede: 'primor',
  });
  assert.equal(p.id, cei01);   // a mesma loja de antes
  const precos = await q(`select pr.nome, x.preco_atual::text as preco from precos x join produtos pr on pr.id = x.produto_id
                           where x.loja_id = $1 order by pr.nome`, [cei01]);
  assert.deepEqual(precos.map((x) => [x.nome, x.preco]), [['CALDO FRANGO KG', '29.90'], ['COCA COLA S/AC 2LT', '10.99'], ['HAMBURGUER PRIMOR BA', '18.90']]);
  // histórico das duas lojas junto no Primor: 9,99 (Primor) e 10,99 (nota)
  assert.deepEqual((await q(`select preco_novo::text as p from historico_precos where loja_id = $1 and produto_id = $2 order by preco_novo`, [cei01, coca])).map((x) => x.p),
    ['9.99', '10.99']);
  assert.deepEqual(await q(`select r.slug, count(*)::int as n from produtos_rede pr join redes r on r.id = pr.rede_id where id_externo_produto like 'nfce:50%' group by 1`),
    [{ slug: 'primor', n: 3 }]);
  assert.deepEqual(await q(`select l.nome from nfce_recebidas n join lojas l on l.id = n.loja_id where n.cnpj = $1`, [CNPJ_BRAVO]), [{ nome: 'Primor Ceilândia' }]);
  assert.deepEqual(await q(`select r.slug, x.origem from rede_cnpj_raiz x join redes r on r.id = x.rede_id where raiz = '53983913'`), [{ slug: 'primor', origem: 'manual' }]);
  const [{ apelidos }] = await q(`select apelidos from redes where slug = 'primor'`);
  assert.deepEqual(apelidos, ['Bravo Comércio de Alimentos', 'Bravo Comercio de Alimentos']);

  // No ranking do produto, perto do Primor
  const rk = await q('select loja, preco::text as preco from cestou_ranking($1, $2, $3, 5)', [coca, PRIMOR.lat, PRIMOR.lng]);
  assert.deepEqual(rk, [{ loja: 'Primor Ceilândia', preco: '10.99' }]);
  // Nenhuma loja a menos de 50 m de outra
  assert.equal((await q(`select count(*)::int as n from lojas a join lojas b on a.id < b.id
                          where a.lat is not null and b.lat is not null and cestou_dist_km(a.lat, a.lng, b.lat, b.lng) < 0.05`))[0].n, 0);

  // Rodar de novo não muda nada
  const antes = await q('select * from precos order by loja_id, produto_id, fonte');
  await db.exec(SQL_017);
  assert.deepEqual(await q('select * from precos order by loja_id, produto_id, fonte'), antes);
  assert.equal((await q(`select array_length(apelidos, 1) as n from redes where slug = 'primor'`))[0].n, 2);

  // A próxima nota do Primor cai direto na cei-01, pelo CNPJ
  const nova = await registrar(notaBravo({ chave: chaveDe(CNPJ_BRAVO, '000150999') }));
  assert.deepEqual([nova.loja, nova.loja_nova, nova.em_revisao], ['Primor Ceilândia', false, false]);
});

test('nota de loja já cadastrada sem CNPJ (mesmo CEP ou mesma quadra): não cria loja; nota em revisão sugerindo a loja', async () => {
  const { q, registrar } = await banco();
  for (const caso of [{ cep: '72215335', endereco: 'QNM 33, Área Especial E' }, { cep: null, endereco: 'QNM 33 Area Especial E Parte B' }]) {
    await q('delete from reportes_preco');
    await q('delete from nfce_recebidas');
    await primorComoAntes(q, caso);
    const lojas = (await q('select count(*)::int as n from lojas'))[0].n;
    const redes = (await q('select count(*)::int as n from redes'))[0].n;
    const r = await registrar(notaBravo());
    assert.deepEqual([r.em_revisao, r.loja_nova, r.loja_id, r.precos_atualizados, r.itens_lidos], [true, false, null, 0, 3], JSON.stringify(caso));
    assert.equal((await q('select count(*)::int as n from lojas'))[0].n, lojas);
    assert.equal((await q('select count(*)::int as n from redes'))[0].n, redes);
    const { id: cei01 } = await primor(q);
    const [nota] = await q(`select status, revisar, loja_sugerida, emitente->>'razao_social' as razao from nfce_recebidas where cnpj = $1`, [CNPJ_BRAVO]);
    assert.deepEqual(nota, { status: 'pendente', revisar: true, loja_sugerida: cei01, razao: 'BRAVO COMERCIO DE ALIMENTOS LTDA' });
    // O robô processa os relatos: o preço da nota em revisão não entra sozinho
    await q('select cestou_processar_reportes()');
    assert.equal((await q(`select count(*)::int as n from precos where loja_id = $1`, [cei01]))[0].n, 0);
    // Mesma nota de novo: não duplica
    assert.deepEqual((({ ja_importada, em_revisao }) => [ja_importada, em_revisao])(await registrar(notaBravo())), [true, true]);
  }
  const [lin] = await q(`select o_que, razao_social, cep, loja_sugerida from v_revisao where o_que like 'nota%'`);
  assert.deepEqual(lin, { o_que: 'nota com loja a confirmar', razao_social: 'BRAVO COMERCIO DE ALIMENTOS LTDA', cep: '72215335', loja_sugerida: 'Primor Ceilândia' });

  // A equipe confirma: preços entram no Primor, o CNPJ e a raiz ficam gravados
  const c = (await q('select cestou_confirmar_nfce($1) as r', [chaveDe(CNPJ_BRAVO)]))[0].r;
  assert.deepEqual([c.confirmada, c.loja, c.precos_atualizados], [true, 'Primor Ceilândia', 3]);
  const p = await primor(q);
  assert.equal(p.cnpj, CNPJ_BRAVO);
  assert.equal((await q(`select count(*)::int as n from precos where loja_id = $1 and fonte = 'nfce'`, [p.id]))[0].n, 3);
  assert.equal((await q(`select count(*)::int as n from v_revisao where o_que like 'nota%'`))[0].n, 0);
  assert.equal((await q(`select emitente from nfce_recebidas where cnpj = $1`, [CNPJ_BRAVO]))[0].emitente, null);
  assert.deepEqual(await q(`select r.slug from rede_cnpj_raiz x join redes r on r.id = x.rede_id where raiz = '53983913'`), [{ slug: 'primor' }]);
});

test('loja com outro CNPJ no mesmo lugar não é sugerida; loja longe e de outra quadra: cria rede e loja em revisão', async () => {
  const { q, registrar } = await banco();
  const cnpj = '11222333000181';
  // Mercado sem nome fantasia, razão social de MEI (nome + CPF), endereço sem loja cadastrada perto
  const r = await registrar(notaBravo({
    chave: chaveDe(cnpj), cnpj,
    emitente: { cnpj, nome: null, razao_social: 'MARIA DE SOUZA 12345678900', endereco: 'QNO 7 CONJUNTO A LOTE 1', bairro: 'CEILANDIA NORTE', cep: '72250701', municipio: 'BRASILIA', uf: 'DF' },
  }));
  assert.deepEqual([r.em_revisao, r.loja_nova, r.loja_no_mapa, r.precos_atualizados], [false, true, false, 3]);
  assert.equal(r.loja, 'Maria De Souza Ceilandia Norte');   // sem o CPF
  assert.equal(r.rede, 'Maria De Souza');
  const [rede] = await q(`select r.revisar, rr.razao_social, rr.nome_fantasia from redes r join redes_revisao rr on rr.rede_id = r.id where r.nome = 'Maria De Souza'`);
  assert.deepEqual(rede, { revisar: true, razao_social: 'MARIA DE SOUZA 12345678900', nome_fantasia: null });
  // Com nome fantasia, ele é o nome da loja no app
  const cnpj2 = '44555666000172';
  const r2 = await registrar(notaBravo({
    chave: chaveDe(cnpj2), cnpj: cnpj2,
    emitente: { cnpj: cnpj2, nome: 'SUPERMERCADO BOM PRECO', razao_social: 'BP COMERCIO DE ALIMENTOS LTDA', endereco: 'QNP 12 LOTE 3', bairro: 'P SUL', cep: '72231200', municipio: 'BRASILIA', uf: 'DF' },
  }));
  assert.equal(r2.loja, 'Supermercado Bom Preco P Sul');
  assert.deepEqual((await q(`select o_que from v_revisao where nome like 'Supermercado Bom Preco%' order by 1`)).map((x) => x.o_que),
    ['loja sem coordenada', 'rede nova da nota']);

  // O app (anon) não lê a razão social nem a lista de revisão; as funções de juntar são só do banco
  const pode = async (papel, obj, priv) => (await q(`select has_table_privilege($1, $2, $3) as ok`, [papel, obj, priv]))[0].ok;
  assert.equal(await pode('anon', 'redes_revisao', 'select'), false);
  assert.equal(await pode('anon', 'v_revisao', 'select'), false);
  for (const f of ['cestou_juntar_loja(uuid, uuid)', 'cestou_juntar_rede(uuid, uuid)', 'cestou_confirmar_nfce(text, uuid)']) {
    assert.equal((await q(`select has_function_privilege('anon', $1, 'execute') as ok`, [f]))[0].ok, false, f);
  }

  // A equipe junta a rede em revisão a uma rede existente: a razão social vira apelido e a loja troca de nome
  const [{ id: de }] = await q(`select id from redes where nome = 'Supermercado Bom Preco'`);
  const [{ id: para }] = await q(`select id from redes where slug = 'tatico'`);
  await q('select cestou_juntar_rede($1, $2)', [de, para]);
  assert.deepEqual(await q(`select l.nome from lojas l where l.cnpj = $1`, [cnpj2]), [{ nome: 'Tático Barato Todo Dia P Sul' }]);
  const [{ apelidos }] = await q(`select apelidos from redes where id = $1`, [para]);
  assert.ok(apelidos.includes('BP COMERCIO DE ALIMENTOS LTDA') && apelidos.includes('SUPERMERCADO BOM PRECO'));
  assert.equal((await q(`select count(*)::int as n from redes_revisao where rede_id = $1`, [de]))[0].n, 0);
});

test('quadra do endereço e nome comercial', async () => {
  const { q } = await banco();
  const quadra = async (t) => (await q('select cestou_quadra($1) as v', [t]))[0].v;
  assert.equal(await quadra('QD QNM 33 LOTE E 0'), 'qnm 33');
  assert.equal(await quadra('QNM 33, Área Especial E, Parte B'), 'qnm 33');
  assert.equal(await quadra('EQNP 26/30, P Sul'), 'eqnp 26');
  assert.equal(await quadra('CNM 01 Lote 5'), 'cnm 1');
  assert.equal(await quadra('Quadra 45, Conjunto B'), null);
  assert.equal(await quadra('QD 22 LT 5'), null);
  assert.equal(await quadra('Rodovia BR-070, Km 8'), null);
  const nome = async (f, r) => (await q('select cestou_nome_comercial($1, $2) as v', [f, r]))[0].v;
  assert.equal(await nome(null, 'BRAVO COMERCIO DE ALIMENTOS LTDA'), 'Bravo Comercio De Alimentos');
  assert.equal(await nome(null, 'SENDAS DISTRIBUIDORA S/A'), 'Sendas Distribuidora');
  assert.equal(await nome(null, 'JOAO DA SILVA 12345678900 - ME'), 'Joao Da Silva');
  assert.equal(await nome('SUPERMERCADO 2 IRMAOS', 'X LTDA'), 'Supermercado 2 Irmaos');
  assert.equal(await nome(null, null), null);
});

test('juntar loja: preço mais novo da origem vence e leva o histórico das duas', async () => {
  const { q } = await banco();
  const [{ id: rede }] = await q(`select id from redes where slug = 'tatico'`);
  const [{ id: a }] = await q(`insert into lojas (rede_id, id_externo_loja, nome, cnpj) values ($1, 'x-a', 'Loja A', '99888777000166') returning id`, [rede]);
  const [{ id: b }] = await q(`insert into lojas (rede_id, id_externo_loja, nome, cep, lat, lng, coord_origem) values ($1, 'x-b', 'Loja B', '72000000', -15.7, -48.0, 'manual') returning id`, [rede]);
  const [{ id: prod }] = await q(`insert into produtos (gtin, nome) values ('07891000100103', 'LEITE') returning id`);
  await q(`insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em) values ($1, $3, 'nfce', 5.00, now() - interval '3 days'), ($2, $3, 'nfce', 4.50, now() - interval '1 day')`, [b, a, prod]);
  await q(`insert into reportes_preco (origem, loja_id, produto_id, preco_visto) values ('divergencia', $1, $2, 4.4)`, [a, prod]);
  const r = (await q('select cestou_juntar_loja($1, $2) as r', [a, b]))[0].r;
  assert.equal(r.juntou, true);
  assert.deepEqual(await q(`select preco_atual::text as p from precos where loja_id = $1`, [b]), [{ p: '4.50' }]);
  assert.deepEqual((await q(`select preco_novo::text as p from historico_precos where loja_id = $1 order by registrado_em, id`, [b])).map((x) => x.p), ['5.00', '4.50']);
  assert.deepEqual(await q(`select cnpj, cep, lat::float8 as lat from lojas where id = $1`, [b]), [{ cnpj: '99888777000166', cep: '72000000', lat: -15.7 }]);
  assert.equal((await q(`select count(*)::int as n from reportes_preco where loja_id = $1`, [b]))[0].n, 1);
  assert.equal((await q(`select count(*)::int as n from lojas where id = $1`, [a]))[0].n, 0);
  assert.equal((await q('select cestou_juntar_loja($1, $2) as r', [a, b]))[0].r.juntou, false);   // de novo: nada
});
