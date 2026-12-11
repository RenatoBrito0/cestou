// Núcleo da Edge Function ler-nfce (supabase/functions/ler-nfce/ler.ts), com a SEFAZ e o banco simulados.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ErroRegistro, processar, registrarPeloPostgrest } from '../../supabase/functions/ler-nfce/ler.ts';

const HTML = readFileSync(new URL('../../cestou-robo/cestou-robo/exemplos/nfce-df-completa.html', import.meta.url), 'utf8');
const CHAVE = '53261106057223032022650210001508551211297793';
const LINK = `https://ww1.receita.fazenda.df.gov.br/DecVisualizador/NfceCompleta/${CHAVE}?token=QUJD:MTIz:NDU2:1796955339`;

function sefaz(status = 200, corpo = HTML) {
  const pedidos = [];
  const buscar = async (url, init) => { pedidos.push({ url, init }); return new Response(corpo, { status }); };
  return { buscar, pedidos };
}
function banco() {
  const chamadas = [];
  const registrar = async (nota, verificada, dispositivo) => { chamadas.push({ nota, verificada, dispositivo }); return { itens_lidos: nota.itens.length }; };
  return { registrar, chamadas };
}

test('link com token: busca a página uma vez, sem seguir redirecionamento, e registra como verificada', async () => {
  const s = sefaz(); const b = banco();
  const [status, corpo] = await processar({ link: LINK, dispositivo: '00000000-0000-4000-8000-00000000000a' }, s.buscar, b.registrar);
  assert.equal(status, 200);
  assert.deepEqual(corpo, { itens_lidos: 4 });
  assert.equal(s.pedidos.length, 1);
  assert.equal(s.pedidos[0].url, LINK);
  assert.equal(s.pedidos[0].init.redirect, 'manual');
  assert.match(s.pedidos[0].init.headers['User-Agent'], /^CestouBot/);
  assert.equal(b.chamadas[0].verificada, true);
  assert.equal(b.chamadas[0].nota.chave, CHAVE);
  assert.equal(b.chamadas[0].dispositivo, '00000000-0000-4000-8000-00000000000a');
  // nada do link nem da página segue para o banco
  const enviado = JSON.stringify(b.chamadas[0].nota);
  assert.ok(!enviado.includes('token') && !enviado.includes('<'));
});

test('link dentro do texto compartilhado ("Veja a nota: https://…") também vale como link', async () => {
  const s = sefaz(); const b = banco();
  const [status] = await processar({ texto: `NFC-e - Consulta\n${LINK}` }, s.buscar, b.registrar);
  assert.equal(status, 200);
  assert.equal(b.chamadas[0].verificada, true);
});

test('token vencido (SEFAZ redireciona ou recusa): mensagem pedindo para ler o QR de novo, nada registrado', async () => {
  for (const st of [302, 403]) {
    const b = banco();
    const [status, corpo] = await processar({ link: LINK }, sefaz(st, 'Proibido').buscar, b.registrar);
    assert.equal(status, 422);
    assert.match(corpo.erro, /Leia o QR Code de novo/);
    assert.equal(b.chamadas.length, 0);
  }
});

test('link do QR (antes da verificação) e dispositivo inválido', async () => {
  const s = sefaz(); const b = banco();
  const [status, corpo] = await processar({ link: `https://ww1.receita.fazenda.df.gov.br/DecVisualizador/nfce/qrcode?p=${CHAVE}|3|1`, dispositivo: 'x' }, s.buscar, b.registrar);
  assert.equal(status, 422);
  assert.match(corpo.erro, /Visualizar NFC-e Detalhada/);
  assert.equal(s.pedidos.length, 0, 'a função não abre a página do CAPTCHA');
});

test('texto colado vai como não verificado; erro do banco (raise) chega à pessoa; erro inesperado não vaza detalhe', async () => {
  const texto = `Chave de acesso\n${CHAVE}\n` + HTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/<[^>]+>/g, '\n');
  const b = banco();
  const [status] = await processar({ texto, dispositivo: '00000000-0000-4000-8000-00000000000b' }, sefaz().buscar, b.registrar);
  assert.equal(status, 200);
  assert.equal(b.chamadas[0].verificada, false);

  const [s2, c2] = await processar({ link: LINK }, sefaz().buscar, async () => { throw new ErroRegistro('Nota com mais de 30 dias: o preço já ficou velho para comparar.'); });
  assert.deepEqual([s2, c2], [422, { erro: 'Nota com mais de 30 dias: o preço já ficou velho para comparar.' }]);
  const [s3, c3] = await processar({ link: LINK }, sefaz().buscar, async () => { throw new Error('conexão recusada em 10.0.0.1'); });
  assert.equal(s3, 500);
  assert.doesNotMatch(c3.erro, /10\.0\.0\.1/);
  const [s4, c4] = await processar({ texto: 'oi, tudo bem?' }, sefaz().buscar, banco().registrar);
  assert.equal(s4, 422);
  assert.match(c4.erro, /Não reconhecemos/);
});

test('registrarPeloPostgrest: chama a RPC com service_role e traduz raise exception (P0001)', async () => {
  const pedidos = [];
  const resp = [new Response('{"loja":"X"}', { status: 200 }), new Response('{"code":"P0001","message":"Limite de 30 notas por dia neste aparelho."}', { status: 400 }), new Response('{"code":"42501","message":"permission denied"}', { status: 401 })];
  const reg = registrarPeloPostgrest('https://exemplo.supabase.co', 'chave-servico', async (url, init) => { pedidos.push({ url, init }); return resp.shift(); });
  assert.deepEqual(await reg({ chave: CHAVE }, true, null), { loja: 'X' });
  assert.equal(pedidos[0].url, 'https://exemplo.supabase.co/rest/v1/rpc/cestou_registrar_nfce');
  assert.deepEqual(JSON.parse(pedidos[0].init.body), { p_nota: { chave: CHAVE }, p_verificada: true, p_dispositivo: null });
  await assert.rejects(reg({}, false, null), (e) => e instanceof ErroRegistro && /Limite de 30/.test(e.message));
  await assert.rejects(reg({}, false, null), (e) => !(e instanceof ErroRegistro));
});
