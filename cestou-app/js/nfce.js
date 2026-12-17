// O que a pessoa trouxe para a tela Escanear: QR Code lido, link colado, texto compartilhado ou só a chave.
// Sem DOM e sem rede: o mesmo módulo serve ao app nativo (WebView) depois.
//
// Caminho 1: QR Code -> a pessoa abre a nota na SEFAZ, passa pela verificação e compartilha a página
//            detalhada (link com token) -> a Edge Function ler-nfce lê os itens.
// Caminho 2 (reserva): texto da nota copiado ou compartilhado -> vai para conferência da equipe.

const DF_QR = 'https://ww1.receita.fazenda.df.gov.br/DecVisualizador/nfce/qrcode?p=';
const LINK_DETALHADO_DF = /https:\/\/ww1\.receita\.fazenda\.df\.gov\.br\/DecVisualizador\/NfceCompleta\/(\d{44})\?token=[^\s"'<>]+/i;

/** 44 dígitos com dígito verificador certo (módulo 11). */
export function chaveValida(chave) {
  if (!/^\d{44}$/.test(chave)) return false;
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(chave[i]) * peso;
  const resto = soma % 11;
  return (resto < 2 ? 0 : 11 - resto) === Number(chave[43]);
}

const ufDaChave = (chave) => (chave.startsWith('53') ? 'DF' : chave.startsWith('52') ? 'GO' : null);

/**
 * Endereço do QR Code da nota no DF, montado só com a chave. Vale para nota emitida online (tpEmis = 1,
 * 35º dígito): o QR versão 3 é "chave|3|1". Nota em contingência precisa do QR impresso.
 */
export function qrDaChave(chave) {
  if (!chaveValida(chave) || ufDaChave(chave) !== 'DF' || chave[34] !== '1') return null;
  return `${DF_QR}${chave}|3|1`;
}

/** Página do QR Code da SEFAZ (DF ou GO): a pessoa ainda precisa abri-la e passar pela verificação. */
function lerUrlQr(texto) {
  let u;
  try { u = new URL(texto.trim()); } catch { return null; }
  const p = u.searchParams.get('p');
  const chave = p?.slice(0, 44) ?? '';
  if (!/^\d{44}$/.test(chave)) return null;
  if (/(^|\.)fazenda\.df\.gov\.br$/i.test(u.hostname)) return { tipo: 'qr', uf: 'DF', chave, url: DF_QR + p };
  if (/(^|\.)sefaz\.go\.gov\.br$/i.test(u.hostname)) return { tipo: 'qr', uf: 'GO', chave, url: u.href.replace(/^http:/, 'https:') };
  return null;
}

/**
 * Classifica a entrada:
 *  { tipo: 'detalhada', link, chave }  página detalhada com token (lê na hora)
 *  { tipo: 'qr', uf, chave, url }      endereço do QR Code: abrir na SEFAZ primeiro
 *  { tipo: 'chave', uf, chave, url }   só a chave (url null quando não dá para montar o QR)
 *  { tipo: 'texto', texto }            texto da nota (vai para conferência)
 *  { tipo: 'vazio' }
 */
export function classificarEntrada(bruto) {
  const texto = String(bruto ?? '').trim();
  if (!texto) return { tipo: 'vazio' };
  const det = texto.match(LINK_DETALHADO_DF);
  if (det) return { tipo: 'detalhada', link: det[0], chave: det[1] };
  const url = texto.match(/https?:\/\/\S+/i)?.[0];
  const qr = url && lerUrlQr(url);
  // QR sozinho ou compartilhado com um título curto em volta
  if (qr && texto.length < url.length + 200) return qr;
  const soDigitos = texto.replace(/[\s.\-/]/g, '');
  if (/^\d{44}$/.test(soDigitos)) {
    if (!chaveValida(soDigitos)) return { tipo: 'chave', uf: ufDaChave(soDigitos), chave: soDigitos, url: null, invalida: true };
    return { tipo: 'chave', uf: ufDaChave(soDigitos), chave: soDigitos, url: qrDaChave(soDigitos) };
  }
  return { tipo: 'texto', texto };
}

/** Junta o que chegou pelo "Compartilhar" (title, text, url) num texto só, sem repetir o link. */
export function juntarCompartilhado({ title = '', text = '', url = '' } = {}) {
  const partes = [title, text, url].map((s) => String(s ?? '').trim()).filter(Boolean);
  // some o pedaço contido em outro (ou repetido: fica o primeiro)
  return partes.filter((p, i) => !partes.some((q, j) => j !== i && (q === p ? j < i : q.includes(p)))).join('\n');
}

/** Frase do resumo depois da leitura (resposta de cestou_registrar_nfce). */
export function resumoLeitura(r) {
  if (r.ja_importada) {
    return { titulo: 'Essa nota já estava no Cestou', texto: `${r.itens_importados ?? 0} itens dela já foram lidos. Obrigado!` };
  }
  const itens = (n) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  if (!r.verificada) {
    return {
      titulo: 'Nota recebida para conferência',
      texto: `Lemos ${itens(r.itens_lidos)}. Como veio por texto, a equipe confere antes de mudar algum preço no app.`,
    };
  }
  const precos = r.precos_atualizados === 1 ? '1 preço atualizado' : `${r.precos_atualizados} preços atualizados`;
  const novos = r.produtos_novos ? ` ${r.produtos_novos === 1 ? '1 produto novo entrou' : `${r.produtos_novos} produtos novos entraram`} no catálogo.` : '';
  const mapa = r.loja_no_mapa === false ? ' Obrigado! Os preços desta loja aparecem no mapa assim que confirmarmos o endereço.' : '';
  return { titulo: precos, texto: `Lemos ${itens(r.itens_lidos)} da nota.${novos}${mapa}` };
}
