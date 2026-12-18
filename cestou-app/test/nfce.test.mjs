import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaveValida, classificarEntrada, juntarCompartilhado, qrDaChave, resumoLeitura } from '../js/nfce.js';

const CHAVE = '53261106057223032022650210001508551211297793'; // Assaí Ceilândia, emitida online (tpEmis 1)
const QR_DF = `https://ww1.receita.fazenda.df.gov.br/DecVisualizador/nfce/qrcode?p=${CHAVE}|3|1`;
const DETALHADA = `https://ww1.receita.fazenda.df.gov.br/DecVisualizador/NfceCompleta/${CHAVE}?token=QWJj:ZGVm/x+y=:1796955339`;

test('chave: dígito verificador e QR montado só com a chave (DF, emissão online)', () => {
  assert.equal(chaveValida(CHAVE), true);
  assert.equal(chaveValida(CHAVE.slice(0, 43) + '4'), false);
  assert.equal(qrDaChave(CHAVE), QR_DF);
  const contingencia = CHAVE.slice(0, 34) + '9' + CHAVE.slice(35);
  assert.equal(qrDaChave(contingencia), null);
});

test('link da página detalhada (com token), sozinho ou no meio do texto compartilhado', () => {
  assert.deepEqual(classificarEntrada(DETALHADA), { tipo: 'detalhada', link: DETALHADA, chave: CHAVE });
  assert.deepEqual(classificarEntrada(`NFC-e\n${DETALHADA}\n`), { tipo: 'detalhada', link: DETALHADA, chave: CHAVE });
});

test('QR Code do DF (qualquer endereço da Fazenda) vira o endereço do ww1; GO fica como veio, em https', () => {
  for (const lido of [`http://www.fazenda.df.gov.br/nfce/qrcode?p=${CHAVE}|3|1`, QR_DF]) {
    assert.deepEqual(classificarEntrada(lido), { tipo: 'qr', uf: 'DF', chave: CHAVE, url: QR_DF });
  }
  const go = `http://nfe.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe?p=52261106057223032022650210001508551211297793|2|1|1|ABC`;
  const r = classificarEntrada(go);
  assert.equal(r.tipo, 'qr');
  assert.equal(r.uf, 'GO');
  assert.ok(r.url.startsWith('https://nfe.sefaz.go.gov.br/'));
  assert.equal(classificarEntrada('https://exemplo.com/?p=' + CHAVE).tipo, 'texto');
});

test('só a chave (com espaços, do jeito que vem impressa)', () => {
  assert.deepEqual(classificarEntrada(CHAVE.replace(/(\d{4})/g, '$1 ')), { tipo: 'chave', uf: 'DF', chave: CHAVE, url: QR_DF });
  assert.equal(classificarEntrada(CHAVE.slice(0, 43) + '4').invalida, true);
  assert.equal(classificarEntrada('   ').tipo, 'vazio');
  assert.equal(classificarEntrada('Item - 1\nARROZ\n…').tipo, 'texto');
});

test('Compartilhar: junta título, texto e link sem repetir', () => {
  assert.equal(juntarCompartilhado({ title: 'NFC-e', text: DETALHADA, url: DETALHADA }), `NFC-e\n${DETALHADA}`);
  assert.equal(juntarCompartilhado({ text: `Veja: ${DETALHADA}`, url: DETALHADA }), `Veja: ${DETALHADA}`);
  assert.equal(juntarCompartilhado({}), '');
});

test('resumo da leitura', () => {
  assert.deepEqual(resumoLeitura({ ja_importada: false, verificada: true, itens_lidos: 86, precos_atualizados: 80, produtos_novos: 3, loja_nova: false, loja_no_mapa: true }),
    { titulo: '80 preços atualizados', texto: 'Lemos 86 itens da nota. 3 produtos novos entraram no catálogo.' });
  assert.match(resumoLeitura({ verificada: true, itens_lidos: 1, precos_atualizados: 1, produtos_novos: 0, loja_nova: true, loja_no_mapa: false }).texto, /Obrigado! Os preços desta loja aparecem no mapa assim que confirmarmos o endereço\./);
  assert.match(resumoLeitura({ verificada: false, itens_lidos: 4 }).texto, /equipe confere/);
  assert.equal(resumoLeitura({ ja_importada: true, itens_importados: 4 }).titulo, 'Essa nota já estava no Cestou');
  // loja a confirmar (017): nenhum preço mudou ainda
  assert.deepEqual(resumoLeitura({ ja_importada: false, verificada: true, em_revisao: true, itens_lidos: 3, precos_atualizados: 0, produtos_novos: 3 }),
    { titulo: 'Nota recebida', texto: 'Lemos 3 itens. Vamos confirmar a loja desta nota antes de os preços aparecerem no app. Obrigado!' });
});
