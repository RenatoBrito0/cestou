/**
 * Leitor de NFC-e (cupom fiscal de mercado). Sem DOM e sem dependências além do normalizar.ts:
 * roda na Edge Function ler-nfce (Deno), nos testes (Node) e, no futuro, no app nativo (WebView).
 *
 * Entradas:
 *  - lerNfceDetalhadaDF(html): página DecVisualizador/NfceCompleta da SEFAZ-DF (aberta pelo link com token);
 *  - lerTextoNfce(texto): texto copiado da nota (página detalhada ou DANFE simplificado).
 *
 * Privacidade: os campos são pedidos por nome, numa lista fechada. Os dados do consumidor (CPF, nome)
 * e a forma de pagamento nunca são lidos: as seções Destinatário e Cobrança são puladas.
 */
import { arred, extrairConteudo, normalizarGtin, numero } from './normalizar.ts';

export type UfNfce = 'DF' | 'GO';

export interface EmitenteNfce {
  cnpj: string | null;
  nome: string | null;          // nome fantasia
  razao_social: string | null;
  endereco: string | null;
  bairro: string | null;
  cep: string | null;
  municipio: string | null;
  uf: string | null;
}

export interface ItemNfce {
  n: number;
  descricao: string;
  ean: string | null;           // GTIN de 14 dígitos (null para "SEM GTIN" e código de balança)
  codigo_loja: string | null;
  ncm: string | null;
  unidade: string;              // UN, KG, PC, CX...
  por_peso: boolean;            // só KG é por peso
  quantidade: number;
  preco_unitario: number | null; // valor unitário de comercialização (por kg, se por_peso)
  desconto: number;
  valor_pago: number;           // valor do item menos o desconto
  preco_pago: number;           // sem desconto: o unitário da nota; com desconto: valor_pago / quantidade
  conteudo_qtd: number | null;
  conteudo_un: 'kg' | 'l' | 'un' | null;
  linhas: number;               // linhas da nota juntadas neste item (produto passado mais de uma vez)
}

export interface NotaNfce {
  chave: string;
  uf: UfNfce;
  cnpj: string;                 // da chave de acesso (confere com o do emitente)
  emitente: EmitenteNfce;
  emitida_em: string | null;    // ISO 8601 com fuso
  total: number | null;
  itens: ItemNfce[];
}

/** Erro com mensagem pronta para a tela. */
export class ErroNfce extends Error {}

// ------------------------------------------------------------------ chave de acesso

/** 44 dígitos com o dígito verificador certo (módulo 11, pesos 2 a 9 da direita para a esquerda). */
export function chaveValida(chave: string): boolean {
  if (!/^\d{44}$/.test(chave)) return false;
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(chave[i]) * peso;
  const resto = soma % 11;
  return (resto < 2 ? 0 : 11 - resto) === Number(chave[43]);
}

export function ufDaChave(chave: string): UfNfce | null {
  return chave.startsWith('53') ? 'DF' : chave.startsWith('52') ? 'GO' : null;
}

/** Página detalhada da SEFAZ-DF com token (o que a pessoa compartilha depois de passar pela verificação). */
const LINK_DETALHADO_DF = /https:\/\/ww1\.receita\.fazenda\.df\.gov\.br\/DecVisualizador\/NfceCompleta\/(\d{44})\?token=[^\s"'<>]+/i;

export function acharLinkDetalhado(texto: string): { link: string; chave: string } | null {
  const m = texto.match(LINK_DETALHADO_DF);
  return m ? { link: m[0], chave: m[1]! } : null;
}

// ------------------------------------------------------------------ utilidades de texto

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function limpar(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (e, n) => ENTIDADES[n.toLowerCase()] ?? e)
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const digitos = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');
const ouNull = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

/** "29/11/2026 14:02:54-03:00" | "29/11/2026 14:02:54" -> ISO (sem fuso = horário de Brasília). */
export function dataEmissao(s: string | null | undefined): string | null {
  const m = (s ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{2}:?\d{2})?/);
  if (!m) return null;
  const fuso = m[7] ? m[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : '-03:00';
  const t = Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] ?? '00'}${fuso}`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Item bruto, como veio da nota (antes de juntar linhas repetidas). */
interface ItemBruto {
  descricao: string;
  ean: string | null;
  codigo: string | null;
  ncm: string | null;
  unidade: string;
  quantidade: number | null;
  valorUnitario: number | null;
  valorTotal: number | null;
  desconto: number | null;
}

// ------------------------------------------------------------------ página detalhada (HTML)

/** Pares rótulo/valor: <div class="sub-titulo">Rótulo</div><div class="campo-xml">valor</div>. O 1º de cada rótulo vale. */
function campos(html: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const [, rotulo, valor] of html.matchAll(/<div class="sub-titulo"[^>]*>([\s\S]*?)<\/div>\s*<div class="campo-xml"[^>]*>([\s\S]*?)<\/div>/g)) {
    const k = limpar(rotulo);
    if (!m.has(k)) m.set(k, limpar(valor));
  }
  return m;
}

/** Trecho de uma aba (do id dela até a próxima aba): o Destinatário e a Cobrança ficam sempre de fora. */
function aba(html: string, id: string): string {
  const ini = html.indexOf(`id="${id}"`);
  if (ini < 0) return '';
  const fim = html.indexOf('id="aba', ini + id.length + 4);
  return html.slice(ini, fim < 0 ? undefined : fim);
}

export function lerNfceDetalhadaDF(html: string, chaveDoLink?: string): NotaNfce {
  const produtos = aba(html, 'abaProdutosServicos');
  if (!produtos) throw new ErroNfce('A página não é a NFC-e detalhada da SEFAZ (o link pode ter expirado).');

  // Aba NF-e: só até o bloco do Destinatário (os dados da nota e a data vêm antes dele)
  const abaNfe = aba(html, 'abaNFe');
  const corte = abaNfe.search(/Destinat[áa]rio/);
  const nfe = campos(corte < 0 ? abaNfe : abaNfe.slice(0, corte));
  const emit = campos(aba(html, 'abaEmitente'));
  const tot = campos(aba(html, 'abaTotais'));

  const itens: ItemBruto[] = produtos.split(/item-accordion/).slice(1).map((trecho) => {
    const f = campos(trecho);
    return {
      descricao: f.get('Descrição') ?? '',
      ean: f.get('Código EAN Comercial') ?? null,
      codigo: f.get('Código do produto') ?? null,
      ncm: f.get('Código NCM') ?? null,
      unidade: f.get('Unidade Comercial') ?? '',
      quantidade: numero(f.get('Quantidade Comercial') ?? f.get('Quantidade')),
      valorUnitario: numero(f.get('Valor Unitário de Comercialização')),
      valorTotal: numero(f.get('Valor(R$)')),
      desconto: numero(f.get('Valor do Desconto')),
    };
  });

  const chave = chaveDoLink ?? digitos(limpar(html).match(/Chave de acesso\s*([\d\s.]{44,70})/i)?.[1]).slice(0, 44);
  return montarNota({
    chave,
    emitente: {
      cnpj: ouNull(digitos(emit.get('CNPJ'))),
      nome: ouNull(emit.get('Nome Fantasia')),
      razao_social: ouNull(emit.get('Nome / Razão Social')),
      endereco: ouNull(emit.get('Endereço')),
      bairro: ouNull(emit.get('Bairro / Distrito')),
      cep: ouNull(digitos(emit.get('CEP'))),
      municipio: ouNull((emit.get('Município') ?? '').replace(/^\d+\s*-\s*/, '')),
      uf: ouNull(emit.get('UF')),
    },
    emitida_em: dataEmissao(nfe.get('Data de Emissão')),
    total: numero(nfe.get('Valor Total da Nota Fiscal') ?? tot.get('Valor Total dos Produtos')),
    itens,
  });
}

// ------------------------------------------------------------------ texto colado

const ROTULOS_ITEM = new Set([
  'Descrição', 'Quantidade', 'Unidade Comercial', 'Valor(R$)', 'Código do produto', 'Código NCM', 'Valor do Desconto',
  'Código EAN Comercial', 'Quantidade Comercial', 'Valor Unitário de Comercialização',
]);
const ROTULOS_CABECALHO = new Set([
  'CNPJ', 'Nome Fantasia', 'Nome / Razão Social', 'Endereço', 'Bairro / Distrito', 'CEP', 'Município', 'UF', 'Data de Emissão',
  'Valor Total da Nota Fiscal', 'Chave de acesso',
]);
/** Títulos de seção: o que vem depois de "Destinatário" ou "Cobrança" é pulado até o próximo título. */
const SECOES = new Set([
  'Dados da NFC-e', 'Dados Básicos', 'Emitente', 'Destinatário', 'Emissão', 'Informações Suplementares', 'Situação',
  'Produtos e Serviços', 'Totais', 'Transporte', 'Cobrança', 'Informações Adicionais',
]);
const PULAR = new Set(['Destinatário', 'Cobrança']);

/** Texto copiado da nota: página detalhada (rótulo numa linha, valor na outra) ou DANFE simplificado ("Qtde.: ... Vl. Unit.: ..."). */
export function lerTextoNfce(texto: string): NotaNfce {
  const linhas = texto.split(/\r?\n/).map((l) => limpar(l)).filter(Boolean);
  if (linhas.some((l) => l === 'Código EAN Comercial' || l === 'Valor Unitário de Comercialização')) return lerTextoDetalhado(linhas);
  if (/Vl\.?\s*Unit/i.test(texto)) return lerTextoSimplificado(texto);
  throw new ErroNfce('Não reconhecemos esse texto como uma NFC-e. Cole o link da nota detalhada ou o texto completo da nota.');
}

function lerTextoDetalhado(linhas: string[]): NotaNfce {
  const cab = new Map<string, string>();
  const brutos: Map<string, string>[] = [];
  let item: Map<string, string> | null = null;
  let pulando = false;
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i]!;
    if (SECOES.has(l)) { pulando = PULAR.has(l); continue; }
    if (pulando) continue;
    if (/^Item\s*-\s*\d+$/i.test(l)) { item = new Map(); brutos.push(item); continue; }
    const prox = linhas[i + 1];
    const valor = prox !== undefined && !ROTULOS_ITEM.has(prox) && !ROTULOS_CABECALHO.has(prox) && !SECOES.has(prox) ? prox : '';
    const alvo = item && ROTULOS_ITEM.has(l) ? item : !item && ROTULOS_CABECALHO.has(l) ? cab : null;
    if (alvo && !alvo.has(l)) { alvo.set(l, valor); if (valor) i++; }
  }
  return montarNota({
    chave: digitos(cab.get('Chave de acesso')).slice(0, 44) || acharChave(linhas.join('\n')),
    emitente: {
      cnpj: ouNull(digitos(cab.get('CNPJ'))),
      nome: ouNull(cab.get('Nome Fantasia')),
      razao_social: ouNull(cab.get('Nome / Razão Social')),
      endereco: ouNull(cab.get('Endereço')),
      bairro: ouNull(cab.get('Bairro / Distrito')),
      cep: ouNull(digitos(cab.get('CEP'))),
      municipio: ouNull((cab.get('Município') ?? '').replace(/^\d+\s*-\s*/, '')),
      uf: ouNull(cab.get('UF')),
    },
    emitida_em: dataEmissao(cab.get('Data de Emissão')),
    total: numero(cab.get('Valor Total da Nota Fiscal')),
    itens: brutos.map((f) => ({
      descricao: f.get('Descrição') ?? '',
      ean: f.get('Código EAN Comercial') ?? null,
      codigo: f.get('Código do produto') ?? null,
      ncm: f.get('Código NCM') ?? null,
      unidade: f.get('Unidade Comercial') ?? '',
      quantidade: numero(f.get('Quantidade Comercial') ?? f.get('Quantidade')),
      valorUnitario: numero(f.get('Valor Unitário de Comercialização')),
      valorTotal: numero(f.get('Valor(R$)')),
      desconto: numero(f.get('Valor do Desconto')),
    })),
  });
}

/** 44 dígitos seguidos ou em grupos de 4 ("5326 1106 ..."), como a chave aparece impressa. */
function acharChave(texto: string): string {
  const m = texto.match(/(?<!\d)(\d{4}(?:[ .]?\d{4}){10})(?!\d)/);
  return m ? digitos(m[1]) : '';
}

/**
 * DANFE simplificado (padrão nacional): "ARROZ CAMIL 5KG (Código: 123) Qtde.:1 UN: UN Vl. Unit.: 27,90 Vl. Total 27,90".
 * Sem EAN: o casamento com o catálogo é pelo nome. Formato do padrão nacional, ainda não conferido com cópia real.
 */
function lerTextoSimplificado(texto: string): NotaNfce {
  const t = texto.replace(/\r/g, '');
  const marcas = [...t.matchAll(/\(\s*C[óo]digo:\s*([^)\s]+)\s*\)/gi)];
  const itens: ItemBruto[] = marcas.map((m, i) => {
    const antes = t.slice(0, m.index).split('\n');
    let descricao = limpar(antes.pop());
    while (!descricao && antes.length) descricao = limpar(antes.pop());
    const resto = t.slice(m.index! + m[0].length, marcas[i + 1]?.index ?? t.length);
    const pega = (re: RegExp) => resto.match(re)?.[1] ?? null;
    return {
      descricao,
      ean: null,
      codigo: m[1]!,
      ncm: null,
      unidade: pega(/UN:\s*([A-Za-z]+)/i) ?? '',
      quantidade: numero(pega(/Qtde\.?:\s*([\d.,]+)/i)),
      valorUnitario: numero(pega(/Vl\.?\s*Unit\.?:?\s*([\d.,]+)/i)),
      valorTotal: numero(pega(/Vl\.?\s*Total\s*:?\s*([\d.,]+)/i)),
      desconto: null,
    };
  });
  return montarNota({
    chave: digitos(t.match(/Chave de acesso:?\s*([\d\s.]{44,70})/i)?.[1]).slice(0, 44) || acharChave(t),
    emitente: {
      cnpj: ouNull(digitos(t.match(/CNPJ:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i)?.[1])),
      nome: null, razao_social: null, endereco: null, bairro: null, cep: null, municipio: null, uf: null,
    },
    emitida_em: dataEmissao(t.match(/Emiss[ãa]o:?\s*(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(?::\d{2})?(?:\s*[+-]\d{2}:?\d{2})?)/i)?.[1]),
    total: null,
    itens,
  });
}

// ------------------------------------------------------------------ regras comuns

/** Valida a nota e junta as linhas repetidas (mesmo EAN, ou mesmo código da loja quando não há EAN). */
function montarNota(n: { chave: string; emitente: EmitenteNfce; emitida_em: string | null; total: number | null; itens: ItemBruto[] }): NotaNfce {
  if (!chaveValida(n.chave)) throw new ErroNfce('Não achamos uma chave de acesso válida (44 números) nesta nota.');
  const uf = ufDaChave(n.chave);
  if (!uf) throw new ErroNfce('Por enquanto só lemos notas do DF e de Goiás.');
  if (n.chave.slice(20, 22) !== '65') throw new ErroNfce('Essa nota não é NFC-e (cupom de mercado).');
  const cnpj = n.chave.slice(6, 20);
  if (n.emitente.cnpj && n.emitente.cnpj !== cnpj) throw new ErroNfce('O CNPJ da nota não bate com a chave de acesso.');

  const juntos = new Map<string, ItemNfce>();
  const brutos: Omit<ItemNfce, 'n'>[] = [];
  for (const b of n.itens) {
    const descricao = limpar(b.descricao);
    const quantidade = b.quantidade ?? 0;
    const unidade = limpar(b.unidade).toUpperCase();
    const bruto = b.valorTotal ?? (b.valorUnitario != null ? arred(b.valorUnitario * quantidade) : 0);
    const desconto = Math.max(0, b.desconto ?? 0);
    if (!descricao || quantidade <= 0 || bruto - desconto <= 0) continue;
    const porPeso = unidade === 'KG';
    const conteudo = extrairConteudo(descricao, porPeso);
    brutos.push({
      descricao,
      ean: normalizarGtin(b.ean),
      codigo_loja: ouNull(limpar(b.codigo)),
      ncm: ouNull(digitos(b.ncm)),
      unidade,
      por_peso: porPeso,
      quantidade,
      preco_unitario: b.valorUnitario,
      desconto,
      valor_pago: arred(bruto - desconto),
      preco_pago: 0,
      conteudo_qtd: conteudo?.qtd ?? null,
      conteudo_un: conteudo?.un ?? null,
      linhas: 1,
    });
  }
  for (const b of brutos) {
    const k = b.ean ? `e${b.ean}` : b.codigo_loja ? `c${b.codigo_loja}` : `d${b.descricao}`;
    const ja = juntos.get(k);
    if (ja) {
      ja.quantidade = +(ja.quantidade + b.quantidade).toFixed(4);
      ja.desconto = arred(ja.desconto + b.desconto);
      ja.valor_pago = arred(ja.valor_pago + b.valor_pago);
      ja.linhas += 1;
    } else {
      juntos.set(k, { n: juntos.size + 1, ...b });
    }
  }
  // O unitário da nota é o preço exato (no item por peso, o total já vem arredondado); com desconto, vale o que foi pago.
  const itens = [...juntos.values()].map((i) => ({
    ...i,
    preco_pago: i.desconto === 0 && i.preco_unitario ? i.preco_unitario : arred(i.valor_pago / i.quantidade),
  }));
  if (!itens.length) throw new ErroNfce('Não achamos itens com preço nesta nota.');
  return { chave: n.chave, uf, cnpj, emitente: n.emitente, emitida_em: n.emitida_em, total: n.total, itens };
}
