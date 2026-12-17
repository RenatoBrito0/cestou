// cestou_registrar_nfce (SQL 012, rede pela raiz do CNPJ no 013) no Postgres embutido, com a nota real já lida pelo leitor do robô (src/nfce.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { criarBanco } from '../dev/banco.mjs';

const NOTA = JSON.parse(readFileSync(new URL('../../cestou-robo/cestou-robo/exemplos/nfce-df.nota.json', import.meta.url), 'utf8'));
const ontem = new Date(Date.now() - 86400000).toISOString();
const nota = (mudar = {}) => ({ ...NOTA, emitida_em: ontem, ...mudar });
// Outra nota válida (chave com dígito verificador certo) de um CNPJ do Atacadão
const CHAVE_ATACADAO = '53261175315333000109650010000123451000012342';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const registrar = async (n, verificada = true, dispositivo = null) =>
  (await q('select cestou_registrar_nfce($1::jsonb, $2, $3) as r', [JSON.stringify(n), verificada, dispositivo]))[0].r;

before(async () => { db = await criarBanco(); });

test('nota do Assaí ("SENDAS DISTRIBUIDORA S/A"): cai no Assaí Ceilândia do 014, sem criar rede, com os produtos e preços da nota', async () => {
  const r = await registrar(nota());
  assert.equal(r.ja_importada, false);
  assert.equal(r.loja_nova, false);
  assert.equal(r.loja_no_mapa, true);    // coordenada do 016 (loja sem lat/lng: teste da outra filial)
  assert.equal(r.rede, 'Assaí Atacadista');
  assert.equal(r.loja, 'Assaí Ceilândia');
  assert.deepEqual([r.itens_lidos, r.produtos_novos, r.precos_atualizados], [4, 4, 4]);
  assert.equal((await q(`select count(*)::int as n from redes where slug like 'sendas%'`))[0].n, 0);

  const [loja] = await q('select cnpj, cep, cidade, uf, lat::float8 as lat from lojas where id = $1', [r.loja_id]);
  assert.deepEqual(loja, { cnpj: '06057223032022', cep: '72215010', cidade: 'Ceilândia', uf: 'DF', lat: -15.820891 });
  const precos = await q(`select p.nome, p.categoria, p.por_peso, p.revisar, pr.fonte, pr.preco_atual::text as preco, pr.coletado_em
                            from precos pr join produtos p on p.id = pr.produto_id where pr.loja_id = $1 order by p.nome`, [r.loja_id]);
  assert.deepEqual(precos.map((x) => [x.nome, x.categoria, x.por_peso, x.preco]), [
    ['CAFE MELIT TRAD 500G', 'Mercearia', false, '23.90'],
    ['LI FGO AURORA FC', 'Carnes e Frios', true, '20.90'],     // linguiça por kg, sem EAN (NCM 1601)
    ['NISSIN UFO 97G CAR', 'Mercearia', false, '10.19'],
    ['TIRINHA FGO AUR 275G', 'Carnes e Frios', false, '6.49'],
  ]);
  assert.ok(precos.every((x) => x.fonte === 'nfce' && x.revisar && x.coletado_em.toISOString() === ontem));
  const [rec] = await q('select uf, cnpj, verificada, itens_importados, status from nfce_recebidas where chave = $1', [NOTA.chave]);
  assert.deepEqual(rec, { uf: 'DF', cnpj: '06057223032022', verificada: true, itens_importados: 4, status: 'lida' });
  const colunas = (await q(`select column_name from information_schema.columns where table_name = 'nfce_recebidas'`)).map((c) => c.column_name);
  assert.ok(!colunas.includes('url'), 'o link da nota nunca é guardado');
});

test('a mesma nota de novo: devolve o resumo da primeira leitura e não duplica nada', async () => {
  const antes = (await q('select count(*)::int as n from precos'))[0].n;
  const r = await registrar(nota());
  assert.equal(r.ja_importada, true);
  assert.equal(r.itens_importados, 4);
  assert.equal((await q('select count(*)::int as n from precos'))[0].n, antes);
});

test('loja pela rede + CEP (CNPJ ainda vazio no cadastro): grava o CNPJ; produto pelo EAN e pelo código da loja', async () => {
  const [{ id: rede }] = await q(`insert into redes (slug, nome, plataforma) values ('atacadao', 'Atacadão', 'faststore') returning id`);
  await q(`insert into lojas (rede_id, id_externo_loja, nome, cep, cidade, lat, lng) values
             ($1, 'atacadaobr14', 'Atacadão Taguatinga', '72105508', 'Taguatinga', -15.83, -48.09),
             ($1, 'atacadaobr61', 'Atacadão Asa Norte', '70770100', 'Brasília', -15.73, -47.90)`, [rede]);
  const r = await registrar(nota({
    chave: CHAVE_ATACADAO, cnpj: '75315333000109',
    emitente: { ...NOTA.emitente, cnpj: '75315333000109', nome: null, razao_social: 'ATACADAO S.A.', cep: '72105508', bairro: 'Taguatinga Norte' },
  }));
  assert.equal(r.loja, 'Atacadão Taguatinga');
  assert.deepEqual([r.loja_nova, r.loja_no_mapa, r.produtos_novos, r.itens_casados], [false, true, 0, 4]);
  assert.equal((await q(`select cnpj from lojas where id_externo_loja = 'atacadaobr14'`))[0].cnpj, '75315333000109');
  assert.equal((await q('select count(*)::int as n from produtos'))[0].n, 4); // café, Nissin e tirinha pelo EAN; linguiça pelo nome/código
});

test('texto colado (não verificado): vira relato para conferência, sem preço, loja ou produto novo', async () => {
  const chave = '53261106057223032022650210001508561211297792'; // outra nota do mesmo Assaí
  const produtos = (await q('select count(*)::int as n from produtos'))[0].n;
  const precos = (await q('select count(*)::int as n from precos'))[0].n;
  const r = await registrar(nota({ chave, itens: NOTA.itens.map((i) => ({ ...i, preco_pago: i.preco_pago - 0.5 })) }), false, '00000000-0000-4000-8000-000000000001');
  assert.deepEqual([r.verificada, r.itens_lidos, r.precos_atualizados, r.produtos_novos], [false, 4, 0, 0]);
  assert.equal(r.loja, 'Assaí Ceilândia'); // CNPJ já conhecido
  assert.equal((await q('select count(*)::int as n from produtos'))[0].n, produtos);
  assert.equal((await q('select count(*)::int as n from precos'))[0].n, precos);
  const rel = await q(`select origem, status, preco_visto::text as p from reportes_preco where chave_nfce = $1 order by n_item`, [chave]);
  assert.deepEqual(rel.map((x) => [x.origem, x.status, x.p]), [
    ['nfce_texto', 'pendente', '5.99'], ['nfce_texto', 'pendente', '20.40'], ['nfce_texto', 'pendente', '23.40'], ['nfce_texto', 'pendente', '9.69'],
  ]);
  // A mesma nota lida depois pelo link da SEFAZ: preços entram e os relatos ficam resolvidos
  const v = await registrar(nota({ chave, itens: NOTA.itens.map((i) => ({ ...i, preco_pago: i.preco_pago - 0.5 })) }));
  assert.deepEqual([v.ja_importada, v.verificada, v.precos_atualizados], [false, true, 4]);
  assert.equal((await q(`select count(*)::int as n from reportes_preco where chave_nfce = $1 and status = 'aceito'`, [chave]))[0].n, 4);
});

test('nota mais velha não sobrescreve o preço de uma nota mais nova; nota com mais de 30 dias é recusada', async () => {
  const anteontem = new Date(Date.now() - 2 * 86400000).toISOString();
  const r = await registrar(nota({ chave: '53261106057223032022650210001508571211297798', emitida_em: anteontem,
    itens: NOTA.itens.map((i) => ({ ...i, preco_pago: 99 })) }));
  assert.equal(r.precos_atualizados, 0);
  await assert.rejects(registrar(nota({ chave: '53261106057223032022650210001508581211297793', emitida_em: '2026-01-02T12:00:00Z' })), /mais de 30 dias/);
  await assert.rejects(registrar(nota({ chave: NOTA.chave.slice(0, 20) + '55' + NOTA.chave.slice(22) })), /Chave de NFC-e inválida/);
});

test('só a Edge Function (service_role) chama a função; o app (anon) não', async () => {
  const pode = async (papel) => (await q(`select has_function_privilege($1, 'cestou_registrar_nfce(jsonb, boolean, uuid)', 'execute') as ok`, [papel]))[0].ok;
  assert.deepEqual([await pode('anon'), await pode('authenticated'), await pode('service_role')], [false, false, true]);
  assert.equal((await q(`select count(*)::int as n from pg_proc where proname = 'cestou_enviar_nfce'`))[0].n, 0);
});

test('departamento pelo NCM do item', async () => {
  const casos = { '04071100': 'Hortifrúti', '04011010': 'Laticínios', '16010000': 'Carnes e Frios', '07133319': 'Grãos', '10063021': 'Grãos',
    '08039000': 'Hortifrúti', '09012100': 'Mercearia', '22021000': 'Bebidas', '23091000': 'Pet Shop', '34011190': 'Higiene',
    '48181000': 'Higiene', '34022000': 'Limpeza', '48182000': 'Limpeza', '96032100': 'Higiene', '87089990': null };
  for (const [ncm, dep] of Object.entries(casos)) {
    assert.equal((await q('select cestou_departamento_ncm($1) as d', [ncm]))[0].d, dep, ncm);
  }
});

test('outra filial do Assaí (CNPJ novo, mesma raiz): rede pela raiz, loja nova no Assaí', async () => {
  // chave com DV certo para o CNPJ 06057223000100 (mesma raiz 06057223)
  const cnpj = '06057223000100';
  const chave = comDv('532611' + cnpj + '65021000150856121129779');
  const r = await registrar(nota({ chave, cnpj, emitente: { ...NOTA.emitente, cnpj, nome: null, razao_social: 'SENDAS DISTRIBUIDORA S/A', bairro: 'Taguatinga Sul', cep: '72000000' } }));
  assert.deepEqual([r.rede, r.loja_nova, r.loja_no_mapa], ['Assaí Atacadista', true, false]);
});

test('rede pelo nome ou apelido: o mais longo vence; achando pelo nome, a raiz fica gravada', async () => {
  const rede = async (t) => (await q('select r.slug from redes r where r.id = cestou_rede_por_nome($1)', [t]))[0]?.slug ?? null;
  await q(`insert into redes (slug, nome, plataforma) values ('atacadao', 'Atacadão', 'faststore') on conflict (slug) do nothing`);
  assert.equal(await rede('ATACADAO DIA A DIA LTDA'), 'dia-a-dia');
  assert.equal(await rede('ATACADAO S.A.'), 'atacadao');
  assert.equal(await rede('TATICO BARATO TODO DIA'), 'tatico');
  assert.equal(await rede('ULTRABOX ATACADO LTDA'), 'ultrabox');
  assert.equal(await rede('PADARIA BOM PAO'), null);

  const cnpj = '12345678000195';
  const chave = comDv('532611' + cnpj + '65001000000123100001234');
  const r = await registrar(nota({ chave, cnpj, emitente: { ...NOTA.emitente, cnpj, nome: 'TATICO', razao_social: 'TATICO COMERCIO LTDA', bairro: 'Ceilandia Sul', cep: null } }));
  assert.equal(r.rede, 'Tático Barato Todo Dia');
  assert.deepEqual(await q(`select x.origem, r.slug from rede_cnpj_raiz x join redes r on r.id = x.rede_id where raiz = '12345678'`), [{ origem: 'nfce', slug: 'tatico' }]);
  // a raiz não é legível pelo app
  assert.equal((await q(`select has_table_privilege('anon', 'rede_cnpj_raiz', 'select') as ok`))[0].ok, false);
});

/** Completa a chave de 43 dígitos com o dígito verificador (módulo 11). */
function comDv(c43) {
  assert.equal(c43.length, 43);
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(c43[i]) * peso;
  const resto = soma % 11;
  return c43 + (resto < 2 ? 0 : 11 - resto);
}
