// O que a pessoa trouxe para a tela Escanear: QR Code lido, link colado, texto compartilhado ou só a chave.
// Sem DOM e sem rede: o mesmo módulo serve ao app nativo (WebView) depois.
//
// Caminho 1: QR Code -> a pessoa abre a nota na SEFAZ, passa pela verificação e compartilha a página
//            detalhada (link com token) -> a Edge Function ler-nfce lê os itens.
// Caminho 2 (reserva): texto da nota copiado ou compartilhado -> vai para conferência da equipe.

const DF_QR = 'https://ww1.receita.fazenda.df.gov.br/DecVisualizador/nfce/qrcode?p=';
const LINK_DETALHADO_DF = /https:\/\/ww1\.receita\.fazenda\.df\.gov\.br\/DecVisualizador\/NfceCompleta\/(\d{44})\?token=[^\s"'<>]+/i;

/** Dígito verificador dos 43 primeiros dígitos: módulo 11, pesos 2 a 9 da direita para a esquerda; resto 0 ou 1 → 0. */
export function dvChave(base43) {
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(base43[i]) * peso;
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** 44 dígitos com dígito verificador certo (módulo 11). */
export function chaveValida(chave) {
  return /^\d{44}$/.test(chave) && dvChave(chave) === Number(chave[43]);
}

const ufDaChave = (chave) => (chave.startsWith('53') ? 'DF' : chave.startsWith('52') ? 'GO' : null);

export const MSG_CHAVE = {
  tamanho: 'A chave tem 44 números.',
  dv: 'Algum número está errado. Confira a chave no cupom.',
  uf: 'Por enquanto só lemos notas do DF e de Goiás.',
  modelo: 'Essa chave não é de cupom fiscal (NFC-e).',
  velha: 'Nota com mais de 30 dias: o preço já ficou velho para comparar.',  // a mesma regra de cestou_registrar_nfce
  contingencia: 'Essa nota precisa do QR Code. Use a câmera ou a foto.',
};
const DIA_MS = 86_400_000;

/** Só os dígitos do que foi digitado ou colado (espaços, pontos, barras somem), no máximo 44. */
export const digitosChave = (texto) => String(texto ?? '').replace(/\D/g, '').slice(0, 44);

/** "5326 1106 0572 …": blocos de 4, como vem impresso no cupom. */
export const formatarChave = (texto) => digitosChave(texto).replace(/(\d{4})(?=\d)/g, '$1 ');

/**
 * Chave de 44 dígitos digitada: { ok, uf, chave, motivo }. Posições (1 = 1ª): UF 1-2, AAMM 3-6, CNPJ 7-20,
 * modelo 21-22, série 23-25, número 26-34, tipo de emissão 35, código 36-43, DV 44.
 * A chave só traz o mês: "mais de 30 dias" vale quando até o último dia do mês já passou de 30 dias.
 */
export function validarChaveNfce(bruto, hoje = new Date()) {
  const chave = String(bruto ?? '').replace(/[\s./-]/g, '');
  const uf = /^\d{2}/.test(chave) ? ufDaChave(chave) : null;
  const nao = (motivo) => ({ ok: false, uf, chave, motivo });
  if (!/^\d{44}$/.test(chave)) return nao(MSG_CHAVE.tamanho);
  if (!chaveValida(chave)) return nao(MSG_CHAVE.dv);
  if (!uf) return nao(MSG_CHAVE.uf);
  if (chave.slice(20, 22) !== '65') return nao(MSG_CHAVE.modelo);
  const ano = 2000 + Number(chave.slice(2, 4));
  const mes = Number(chave.slice(4, 6));                                  // 1 a 12
  if (mes < 1 || mes > 12 || ano * 12 + mes - 1 > hoje.getFullYear() * 12 + hoje.getMonth()) return nao(MSG_CHAVE.dv); // mês futuro: digitação
  if (new Date(ano, mes, 1) < new Date(hoje.getTime() - 30 * DIA_MS)) return nao(MSG_CHAVE.velha);
  if (chave[34] !== '1') return nao(MSG_CHAVE.contingencia);
  return { ok: true, uf, chave, motivo: null };
}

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
  if (r.em_revisao) {   // loja da nota parece uma já cadastrada: a equipe confirma antes (SQL 017)
    return { titulo: 'Nota recebida', texto: `Lemos ${itens(r.itens_lidos)}. Vamos confirmar a loja desta nota antes de os preços aparecerem no app. Obrigado!` };
  }
  const precos = r.precos_atualizados === 1 ? '1 preço atualizado' : `${r.precos_atualizados} preços atualizados`;
  const novos = r.produtos_novos ? ` ${r.produtos_novos === 1 ? '1 produto novo entrou' : `${r.produtos_novos} produtos novos entraram`} no catálogo.` : '';
  const mapa = r.loja_no_mapa === false ? ' Obrigado! Os preços desta loja aparecem no mapa assim que confirmarmos o endereço.' : '';
  return { titulo: precos, texto: `Lemos ${itens(r.itens_lidos)} da nota.${novos}${mapa}` };
}
