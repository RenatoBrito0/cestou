import type { LinhaPreco, OfertaColetada } from './tipos.js';

/** Confere o dígito verificador de GTIN-8/12/13/14. */
export function gtinValido(d: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(d) || /^0+$/.test(d)) return false;
  const ds = d.split('').map(Number);
  const dv = ds.pop()!;
  let soma = 0;
  ds.reverse().forEach((n, i) => (soma += n * (i % 2 === 0 ? 3 : 1)));
  return (10 - (soma % 10)) % 10 === dv;
}

/**
 * EAN/GTIN -> 14 dígitos com zeros à esquerda (a mesma regra deve valer
 * para o leitor de NFC-e, senão o mesmo produto vira dois).
 * Retorna null para "SEM GTIN", inválidos e códigos internos de balança
 * (EAN-13 começando com 2), que não identificam o produto entre redes.
 */
export function normalizarGtin(bruto: string | null | undefined): string | null {
  const d = (bruto ?? '').replace(/\D/g, '');
  if (!d || !gtinValido(d)) return null;
  if (d.length === 13 && d.startsWith('2')) return null;
  return d.padStart(14, '0');
}

const RUIDO = /\b(UN|UND|UNID|UNIDADE|KG|KILO|QUILO|GRANEL|BANDEJA|BDJ|APROX|APROXIMADAMENTE|PCT|PACOTE|CADA|POR|PESO|VARIAVEL|AO|O|A|DE|DA|DO)\b/g;

/**
 * Código interno para itens sem GTIN (hortifrúti/granel):
 * "Abacaxi Pérola Unidade" e "ABACAXI PEROLA UN" -> "CST-ABACAXI-PEROLA".
 * O peso só é removido de itens vendidos por peso (num pacote, 500 g ≠ 1 kg).
 */
export function codigoInterno(nome: string, porPeso: boolean): string {
  let s = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (porPeso) s = s.replace(/\b\d+(?:[.,]\d+)?\s*(KG|G|GR|GRS)\b/g, ' ');
  s = s.replace(/[^A-Z0-9]+/g, ' ').replace(RUIDO, ' ').trim().replace(/\s+/g, '-');
  return `CST-${s || 'SEM-NOME'}`;
}

export interface Conteudo {
  qtd: number;
  un: 'kg' | 'l' | 'un';
}

const UNIDADE_MEDIDA = String.raw`(kg|kgs|quilos?|g|gr|grs|gramas?|ml|l|lt|lts|litros?)`;

function paraBase(qtd: number, u: string): Conteudo {
  if (/^(kg|kgs|quilo|quilos)$/.test(u)) return { qtd, un: 'kg' };
  if (/^(g|gr|grs|grama|gramas)$/.test(u)) return { qtd: qtd / 1000, un: 'kg' };
  if (u === 'ml') return { qtd: qtd / 1000, un: 'l' };
  return { qtd, un: 'l' };
}

/** "1.000" (milhar) -> 1000; "1.5" -> 1.5 */
const num = (s: string) => parseFloat(/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);

/**
 * Conteúdo da embalagem a partir do nome, para comparar preço por kg/litro/unidade:
 *   "Arroz Tipo 1 Camil 5kg"           -> { 5, kg }
 *   "Cerveja Lata 12x350ml"            -> { 4.2, l }
 *   "Leite em Pó 400g"                 -> { 0.4, kg }
 *   "Ovos Brancos c/30" / "30 unidades"-> { 30, un }
 *   "Papel Higiênico 12 rolos 30m"     -> { 12, un }
 * Itens vendidos por peso valem sempre { 1, kg } (o preço já é por kg).
 */
export function extrairConteudo(nome: string, porPeso: boolean): Conteudo | null {
  if (porPeso) return { qtd: 1, un: 'kg' };
  const s = nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/(\d),(\d)/g, '$1.$2');

  // Multipack: "12x350ml", "6 x 1,5l"
  const mx = s.match(new RegExp(String.raw`(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*${UNIDADE_MEDIDA}\b`));
  if (mx) {
    const b = paraBase(num(mx[2]), mx[3]);
    return { qtd: +(b.qtd * Number(mx[1])).toFixed(4), un: b.un };
  }

  // Quantidade de unidades: "30 unidades", "12 rolos", "c/30", "dúzia"
  const mu = s.match(/(\d+)\s*(un|und|unid|unidades?|rolos?|rl|sachês?|saches?)\b/);
  const mc = s.match(/\b(?:c\/|com|pack|cx|caixa|fardo|leve)\s*(\d+)\b/);
  const duzia = /\b(duzia|dz)\b/.test(s);

  // Medida simples: usa a ÚLTIMA ocorrência ("Café 500g Pacote" / "Sabão 5x200g" já tratado acima)
  const medidas = [...s.matchAll(new RegExp(String.raw`(\d+(?:\.\d+)?)\s*${UNIDADE_MEDIDA}\b`, 'g'))];
  const m = medidas.at(-1);
  if (m) {
    const b = paraBase(num(m[1]), m[2]);
    const mult = mc && !mu ? Number(mc[1]) : 1; // "Cerveja lata 350ml c/12"
    if (b.qtd > 0) return { qtd: +(b.qtd * mult).toFixed(4), un: b.un };
  }
  if (mu) return { qtd: Number(mu[1]), un: 'un' };
  if (mc) return { qtd: Number(mc[1]), un: 'un' };
  if (duzia) return { qtd: 12, un: 'un' };
  return null;
}

export const arred = (n: number) => Math.round(n * 100) / 100;

/** "R$ 1.234,56" | "12.90" | 12.9 -> 12.9 */
export function numero(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[^\d,.-]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** "2026-12-31", "2026-12-31T23:59:59-03:00", "31/12/2026" -> ISO; inválida -> null */
export function dataIso(v: string | null): string | null {
  if (!v) return null;
  const br = v.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  // data sem hora = vale até o fim do dia (horário de Brasília)
  const s = br ? `${br[3]}-${br[2]}-${br[1]}T23:59:59-03:00` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59:59-03:00` : v;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

const posInt = (n: number | null) => (n != null && n > 0 ? Math.floor(n) : null);
const posPreco = (n: number | null) => (n != null && n > 0 ? arred(n) : null);

export function paraLinha(o: OfertaColetada): LinhaPreco | null {
  if (!o.idExternoProduto || !o.nome || !(o.preco > 0) || o.preco > 100_000) return null;
  const gtin = normalizarGtin(o.gtinBruto);
  const nome = o.nome.replace(/\s+/g, ' ').trim();
  const conteudo = extrairConteudo(nome, o.porPeso);
  const atacado = o.precoAtacado != null && o.precoAtacado > 0 && o.precoAtacado < o.preco
    && o.qtdMinAtacado != null && o.qtdMinAtacado > 1;
  return {
    conteudo_qtd: conteudo?.qtd ?? null,
    conteudo_un: conteudo?.un ?? null,
    id_externo_produto: String(o.idExternoProduto),
    sku: o.sku,
    gtin,
    codigo_interno: gtin ? null : codigoInterno(nome, o.porPeso),
    nome,
    marca: o.marca?.trim() || null,
    categoria: o.categoria?.trim() || null,
    unidade: o.porPeso ? 'KG' : 'UN',
    por_peso: o.porPeso,
    preco: arred(o.preco),
    preco_lista: o.precoLista && o.precoLista > o.preco ? arred(o.precoLista) : null,
    // só é "atacado" se for mais barato que o unitário e tiver quantidade mínima
    preco_atacado: atacado ? posPreco(o.precoAtacado) : null,
    qtd_min_atacado: atacado ? posInt(o.qtdMinAtacado) : null,
    limite_maximo_unidades: posInt(o.limiteMaximoUnidades),
    disponivel: o.disponivel,
    url: o.url,
    promo_ate: dataIso(o.promoAte),
    so_site: o.soSite,
    so_atacado: o.soAtacado === true,
    imagem_url: o.imagemUrl?.trim() || null,
  };
}
