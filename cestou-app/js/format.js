// Funções puras de formatação (testadas em test/format.test.mjs).

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const num1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const n = (v) => (v == null || v === '' ? null : Number(v));

/** 7.29 -> "R$ 7,29" */
export function moeda(v) {
  const x = n(v);
  return x == null || !Number.isFinite(x) ? '—' : brl.format(x).replace(/ /g, ' ');
}

/** preço proporcional: (5, 'kg') -> "R$ 5,00/kg" ; un -> "R$ 0,83/un" */
export function precoRef(v, un) {
  if (n(v) == null || !un) return '';
  const rotulo = { kg: 'kg', l: 'L', un: 'un' }[un] ?? un;
  return `${moeda(v)}/${rotulo}`;
}

/** Atacadão: "R$ 7,29 un. | R$ 6,99 lev. 6+" (só quando há desconto por quantidade) */
export function textoAtacado(preco, precoAtacado, qtdMin) {
  const p = n(preco), pa = n(precoAtacado), q = n(qtdMin);
  if (pa == null || q == null || q < 2 || !(pa < p)) return '';
  return `${moeda(p)} un. | ${moeda(pa)} lev. ${q}+`;
}

/** "+R$ 0,50 (+2,0%)" ; 0 ou nulo -> "" */
export function textoDiferenca(diffReais, diffPct) {
  const d = n(diffReais);
  if (d == null || d <= 0) return '';
  const pct = n(diffPct);
  return `+${moeda(d)}${pct != null ? ` (+${num1.format(pct)}%)` : ''}`;
}

/** 0.6 -> "600 m" ; 6.1 -> "6,1 km" */
export function distancia(km) {
  const x = n(km);
  if (x == null) return '';
  return x < 1 ? `${Math.max(50, Math.round((x * 1000) / 50) * 50)} m` : `${num1.format(x)} km`;
}

/** horas desde a coleta -> { texto, velho }. Acima de 48 h o preço é marcado como desatualizado. */
export function idade(horas) {
  const h = n(horas);
  if (h == null) return { texto: '', velho: false };
  let texto;
  if (h < 1) texto = `visto há ${Math.max(1, Math.round(h * 60))} min`;
  else if (h < 24) texto = `visto há ${Math.floor(h)}h`;
  else {
    const d = Math.floor(h / 24);
    texto = `visto há ${d} dia${d > 1 ? 's' : ''}`;
  }
  return { texto, velho: h > 48 };
}

export const ROTULO_FONTE = {
  site: 'site da rede',
  nfce: 'nota fiscal',
  manual: 'anotado na loja',
  usuario: 'cliente confirmou',
  lojista: 'lojista',
};

/** "2026-12-12T02:59:59Z" -> "11/12" (horário de Brasília) */
export function diaMes(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
}

/** Conteúdo da embalagem: (5,'kg') -> "5 kg" ; (0.9,'l') -> "900 ml" ; (30,'un') -> "30 un" */
export function conteudo(qtd, un) {
  const q = n(qtd);
  if (q == null || !un) return '';
  if (un === 'kg') return q < 1 ? `${Math.round(q * 1000)} g` : `${num1.format(q)} kg`;
  if (un === 'l') return q < 1 ? `${Math.round(q * 1000)} ml` : `${num1.format(q)} L`;
  return `${q} un`;
}

/** Link de rota (Google Maps abre o app no celular). */
export function urlRota(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/**
 * Série do histórico -> estatísticas. O preço vale do ponto até o próximo
 * (degrau), então a média é ponderada pelo tempo, não pela quantidade de pontos.
 * pontos: [{ registrado_em, preco }] em ordem; fim = agora.
 */
export function estatisticas(pontos, fim = Date.now()) {
  const ps = pontos.map((p) => ({ t: Date.parse(p.registrado_em), v: Number(p.preco) })).filter((p) => Number.isFinite(p.t));
  if (!ps.length) return null;
  let soma = 0, dur = 0;
  ps.forEach((p, i) => {
    const ate = i + 1 < ps.length ? ps[i + 1].t : fim;
    const d = Math.max(0, ate - p.t);
    soma += p.v * d;
    dur += d;
  });
  const valores = ps.map((p) => p.v);
  return {
    min: Math.min(...valores),
    max: Math.max(...valores),
    media: dur > 0 ? Math.round((soma / dur) * 100) / 100 : ps.at(-1).v,
    atual: ps.at(-1).v,
    mudancas: ps.length - 1,
  };
}

/** "72215110" ou "72215-110" -> "72215110" ; inválido -> null */
export function limparCep(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 8 ? d : null;
}

// Só aceita imagem por https (vem do cadastro do produto, coletado do site da rede).
export function urlImagem(v) {
  if (!v) return null;
  try {
    const u = new URL(String(v).trim());
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const milhar = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
/** Etiqueta de gôndola: 21.99 -> { reais: '21', centavos: '99' } (centavos em sobrescrito na tela). */
export function etiqueta(v) {
  const x = n(v);
  if (x == null || !Number.isFinite(x)) return null;
  const cent = Math.round(x * 100);
  return { reais: milhar.format(Math.floor(cent / 100)), centavos: String(cent % 100).padStart(2, '0') };
}

/** 7.1 -> "−7%" (inteiro, sinal de menos de verdade; nunca "−0%"); 0 ou nulo -> "" */
export function textoQueda(pct) {
  const x = n(pct);
  return x == null || !(x > 0) ? '' : `−${Math.max(1, Math.round(x))}%`;
}
