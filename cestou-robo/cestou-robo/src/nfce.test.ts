import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acharLinkDetalhado, chaveValida, ErroNfce, lerNfceDetalhadaDF, lerTextoNfce, ufDaChave } from './nfce.ts';

// Recorte da nota real do Assaí Ceilândia (SEFAZ-DF, 29/11/2026): 5 linhas, uma delas repetida.
const HTML = readFileSync('exemplos/nfce-df-completa.html', 'utf8');
const CHAVE = '53261106057223032022650210001508551211297793';
const ESPERADO = JSON.parse(readFileSync('exemplos/nfce-df.nota.json', 'utf8'));

// Dados de consumidor inventados, para provar que o leitor não os lê
const CPF = '123.456.789-09';
const NOME = 'FULANO DE TAL CONSUMIDOR';
const col = (rotulo: string, valor: string) => `<div class="col"><div class="sub-titulo">${rotulo}</div><div class="campo-xml">${valor}</div></div>`;
const blocoConsumidor = `<div class="card"><div class="card-header">Destinatário</div><div class="row">${col('CPF', CPF)}${col('Nome / Razão Social', NOME)}${col('CNPJ', '11.222.333/0001-81')}</div></div>`;

/** "innerText" grosseiro: espaços do código viram um só e cada tag vira quebra de linha (como a cópia do texto da página). */
const comoTexto = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/<[^>]+>/g, '\n');

test('NFC-e detalhada do DF (página real): emitente, data, itens, EAN, kg e linhas repetidas', () => {
  const n = lerNfceDetalhadaDF(HTML, CHAVE);
  assert.deepEqual(n, ESPERADO);
  assert.equal(n.uf, 'DF');
  assert.equal(n.cnpj, '06057223032022');
  assert.equal(n.emitente.nome, 'Loja 52 - Ceilandia');
  assert.equal(n.emitente.municipio, 'Brasilia'); // "5300108 - Brasilia" sem o código do IBGE
  assert.equal(n.emitida_em, '2026-11-29T17:02:54.000Z'); // 14:02:54 em Brasília
  assert.equal(n.itens.length, 4); // 5 linhas: o café passou duas vezes
  const [tirinha, linguica, cafe] = n.itens;
  assert.deepEqual([tirinha!.ean, tirinha!.preco_pago, tirinha!.conteudo_qtd, tirinha!.conteudo_un], ['07891164110642', 6.49, 0.275, 'kg']);
  assert.deepEqual([linguica!.ean, linguica!.por_peso, linguica!.quantidade, linguica!.preco_pago], [null, true, 0.756, 20.9]); // "SEM GTIN", por kg
  assert.deepEqual([cafe!.linhas, cafe!.quantidade, cafe!.valor_pago, cafe!.preco_pago], [2, 2, 47.8, 23.9]);
});

test('privacidade: dados do consumidor e cobrança nunca entram no resultado, nem confundem o emitente', () => {
  const html = HTML
    .replace('<div class="card"><div class="card-header">Emissão</div>', `${blocoConsumidor}<div class="card"><div class="card-header">Emissão</div>`)
    .replace('<div class="tab-pane" id="abaProdutosServicos">',
      `<div class="tab-pane" id="abaDestinatario">${blocoConsumidor}</div><div class="tab-pane" id="abaCobranca">${col('Forma de Pagamento', '03 - Cartão de Crédito')}</div><div class="tab-pane" id="abaProdutosServicos">`);
  const n = lerNfceDetalhadaDF(html, CHAVE);
  const json = JSON.stringify(n);
  for (const proibido of [CPF, '12345678909', NOME, 'Cartão', '11222333000181']) assert.ok(!json.includes(proibido), proibido);
  assert.deepEqual(n.emitente, ESPERADO.emitente);
});

test('desconto no item: preço pago = (valor - desconto) / quantidade', () => {
  const html = HTML.replace(/(Valor do Desconto\s*<\/div><div class="campo-xml">)\s*</, '$11,00<');
  const tirinha = lerNfceDetalhadaDF(html, CHAVE).itens[0]!;
  assert.deepEqual([tirinha.desconto, tirinha.valor_pago, tirinha.preco_pago], [1, 11.98, 5.99]);
});

test('chave de acesso: dígito verificador, UF e CNPJ do emitente', () => {
  assert.equal(chaveValida(CHAVE), true);
  assert.equal(chaveValida(CHAVE.slice(0, 43) + '0'), false);
  assert.equal(chaveValida('123'), false);
  assert.deepEqual([ufDaChave(CHAVE), ufDaChave('52' + CHAVE.slice(2)), ufDaChave('35' + CHAVE.slice(2))], ['DF', 'GO', null]);
  assert.throws(() => lerNfceDetalhadaDF(HTML, CHAVE.slice(0, 43) + '0'), ErroNfce);
  const outroCnpj = HTML.replaceAll('06.057.223/0320-22', '06.057.223/0001-82');
  assert.throws(() => lerNfceDetalhadaDF(outroCnpj, CHAVE), /CNPJ da nota não bate/);
  assert.throws(() => lerNfceDetalhadaDF('<html>Proibido</html>', CHAVE), /expirado/);
});

test('link da nota detalhada no texto compartilhado (com título e espaços em volta)', () => {
  const link = `https://ww1.receita.fazenda.df.gov.br/DecVisualizador/NfceCompleta/${CHAVE}?token=QWJj:ZGVm/x+y=:123abc:1796955339`;
  assert.deepEqual(acharLinkDetalhado(`Index\n${link} `), { link, chave: CHAVE });
  assert.equal(acharLinkDetalhado(`https://www.fazenda.df.gov.br/nfce/qrcode?p=${CHAVE}|3|1`), null); // QR Code: ainda precisa passar pela SEFAZ
  assert.equal(acharLinkDetalhado(`https://outro.site/DecVisualizador/NfceCompleta/${CHAVE}?token=x`), null);
});

test('texto copiado da nota detalhada: mesmos itens; o bloco do consumidor é pulado', () => {
  const texto = `Chave de acesso\n${CHAVE.replace(/(\d{4})/g, '$1 ')}\n` +
    comoTexto(HTML.replace('<div class="card"><div class="card-header">Emissão</div>', `${blocoConsumidor}<div class="card"><div class="card-header">Emissão</div>`));
  const n = lerTextoNfce(texto);
  assert.deepEqual(n.itens, ESPERADO.itens);
  assert.deepEqual(n.emitente, ESPERADO.emitente);
  assert.equal(n.emitida_em, ESPERADO.emitida_em);
  assert.ok(!JSON.stringify(n).includes(NOME));
});

test('texto do DANFE simplificado: itens sem EAN, kg, chave em grupos de 4 e CNPJ', () => {
  const texto = [
    'SENDAS DISTRIBUIDORA S/A', 'CNPJ: 06.057.223/0320-22', 'Q QNM 11 LOTE 6, Ceilandia, Brasilia, DF',
    'TIRINHA FGO AUR 275G', '(Código: 1204713 )', 'Qtde.:2 UN: Un Vl. Unit.: 6,49', 'Vl. Total', '12,98',
    'LI FGO AURORA FC (Código: 7786 ) Qtde.:0,756 UN: Kg Vl. Unit.: 20,90 Vl. Total 15,80',
    'Qtd. total de itens: 2', 'Valor a pagar R$: 28,78',
    'Emissão: 29/11/2026 14:02:54', 'Chave de acesso:', CHAVE.replace(/(\d{4})/g, '$1 '),
  ].join('\n');
  const n = lerTextoNfce(texto);
  assert.equal(n.chave, CHAVE);
  assert.equal(n.emitente.cnpj, '06057223032022');
  assert.equal(n.emitida_em, '2026-11-29T17:02:54.000Z');
  assert.deepEqual(n.itens.map((i) => [i.descricao, i.codigo_loja, i.ean, i.unidade, i.quantidade, i.preco_pago]), [
    ['TIRINHA FGO AUR 275G', '1204713', null, 'UN', 2, 6.49],
    ['LI FGO AURORA FC', '7786', null, 'KG', 0.756, 20.9],
  ]);
});

test('texto que não é nota: mensagem para a tela', () => {
  assert.throws(() => lerTextoNfce('lista de compras: arroz, feijão'), /Não reconhecemos esse texto/);
});
