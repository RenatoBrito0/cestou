// Gráfico de degraus do histórico (SVG puro, sem biblioteca).
import { diaMes, moeda } from './format.js';

/**
 * pontos: [{ registrado_em, preco }] ordenados. O preço vale até o próximo ponto; o último vai até agora.
 * Retorna a string SVG.
 */
export function svgHistorico(pontos, { media, largura = 360, altura = 170 } = {}) {
  const ps = pontos.map((p) => ({ t: Date.parse(p.registrado_em), v: Number(p.preco) }));
  if (!ps.length) return '';
  const agora = Date.now();
  const t0 = Math.min(ps[0].t, agora - 86400e3);
  const vals = ps.map((p) => p.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const folga = Math.max((hi - lo) * 0.15, hi * 0.03, 0.1);
  lo -= folga; hi += folga;

  const m = { e: 52, d: 10, t: 12, b: 24 };
  const W = largura - m.e - m.d, H = altura - m.t - m.b;
  const x = (t) => m.e + ((t - t0) / (agora - t0)) * W;
  const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * H;

  let d = `M${x(ps[0].t).toFixed(1)},${y(ps[0].v).toFixed(1)}`;
  ps.forEach((p, i) => {
    const prox = i + 1 < ps.length ? ps[i + 1] : null;
    d += ` H${x(prox ? prox.t : agora).toFixed(1)}`;
    if (prox) d += ` V${y(prox.v).toFixed(1)}`;
  });
  const area = `${d} V${m.t + H} H${x(ps[0].t).toFixed(1)} Z`;
  const ultimo = ps.at(-1);
  const minV = Math.min(...vals), maxV = Math.max(...vals);

  const linhaMedia = media != null
    ? `<line x1="${m.e}" x2="${m.e + W}" y1="${y(media).toFixed(1)}" y2="${y(media).toFixed(1)}" class="g-media"/>`
    : '';
  const rot = (v) => `<text x="${m.e - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${moeda(v).replace('R$ ', '')}</text>`;

  return `<svg viewBox="0 0 ${largura} ${altura}" class="grafico" role="img"
    aria-label="Preço de ${moeda(ps[0].v)} a ${moeda(ultimo.v)} no período">
    <line x1="${m.e}" x2="${m.e + W}" y1="${m.t + H}" y2="${m.t + H}" class="g-eixo"/>
    ${rot(maxV)}${minV !== maxV ? rot(minV) : ''}
    ${linhaMedia}
    <path d="${area}" class="g-area"/>
    <path d="${d}" class="g-linha"/>
    <circle cx="${x(agora).toFixed(1)}" cy="${y(ultimo.v).toFixed(1)}" r="4" class="g-ponto"/>
    <text x="${m.e}" y="${altura - 6}">${diaMes(new Date(t0).toISOString())}</text>
    <text x="${m.e + W}" y="${altura - 6}" text-anchor="end">hoje</text>
  </svg>`;
}
