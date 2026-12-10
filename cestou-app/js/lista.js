// Lista de compras: guardada só no aparelho (sem login). Funções puras + leitura/gravação.
// Item de produto: { chave: 'p:<id>', produto_id, nome, imagem_url, qtd }
// Item livre:      { chave: 't:<termo normalizado>', termo, qtd }  -> o mais barato da filial que combina
export const CHAVE = 'cestou.lista.v1';
const QTD_MAX = 99;

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const r2 = (v) => Math.round(v * 100) / 100;

export function carregar(armazem = globalThis.localStorage) {
  try {
    const l = JSON.parse(armazem?.getItem(CHAVE) ?? '[]');
    return Array.isArray(l) ? l.filter((it) => it && typeof it.chave === 'string' && it.qtd >= 1) : [];
  } catch {
    return [];
  }
}

export function salvar(lista, armazem = globalThis.localStorage) {
  armazem?.setItem(CHAVE, JSON.stringify(lista));
}

function somar(lista, chave, novo) {
  return lista.some((it) => it.chave === chave)
    ? lista.map((it) => (it.chave === chave ? { ...it, qtd: Math.min(QTD_MAX, it.qtd + 1) } : it))
    : [...lista, novo];
}

export function adicionarProduto(lista, { produto_id, nome, imagem_url = null }) {
  const chave = `p:${produto_id}`;
  return somar(lista, chave, { chave, produto_id, nome, imagem_url, qtd: 1 });
}

export function adicionarTermo(lista, termoBruto) {
  const termo = String(termoBruto ?? '').replace(/\s+/g, ' ').trim();
  if (termo.length < 2) return lista;
  const chave = `t:${semAcento(termo)}`;
  return somar(lista, chave, { chave, termo, qtd: 1 });
}

export function mudarQtd(lista, chave, delta) {
  return lista.map((it) => (it.chave === chave ? { ...it, qtd: Math.min(QTD_MAX, Math.max(1, it.qtd + delta)) } : it));
}

export const remover = (lista, chave) => lista.filter((it) => it.chave !== chave);
export const contar = (lista) => lista.length;

/** Corpo de cestou_comparar_cesta: i = posição do item na lista. */
export function paraConsulta(lista) {
  return lista.map((it, i) => (it.produto_id
    ? { i, produto_id: it.produto_id, qtd: it.qtd }
    : { i, termo: it.termo, qtd: it.qtd }));
}

/**
 * Soma a lista em cada filial e escolhe o vencedor.
 * Ordem: menos itens faltando, menor total, mais perto. Total de filial com item faltando
 * não é comparável com o de outra; por isso a economia só sai quando as duas primeiras
 * têm exatamente os mesmos itens.
 * @returns {{ lojas, vencedor, segundo, economia: number|null, completo: boolean }}
 */
export function compararCesta(lista, linhas, { horasRecente = 72 } = {}) {
  const porLoja = new Map();
  for (const l of linhas) {
    let g = porLoja.get(l.loja_id);
    if (!g) {
      g = { loja_id: l.loja_id, loja: l.loja, rede: l.rede, distancia_km: Number(l.distancia_km), lat: l.lat, lng: l.lng, total: 0, itens: {} };
      porLoja.set(l.loja_id, g);
    }
    g.itens[l.item] = l;
    g.total = r2(g.total + Number(l.subtotal));
  }
  const lojas = [...porLoja.values()].map((g) => {
    const faltando = lista.map((_, i) => i).filter((i) => !g.itens[i]);
    const antigos = Object.values(g.itens).filter((l) => Number(l.horas_desde) > horasRecente).map((l) => l.item).sort((a, b) => a - b);
    return { ...g, encontrados: lista.length - faltando.length, faltando, antigos };
  });
  lojas.sort((a, b) => a.faltando.length - b.faltando.length || a.total - b.total || a.distancia_km - b.distancia_km);

  const [vencedor = null, segundo = null] = lojas;
  const mesmosItens = vencedor && segundo && vencedor.faltando.join() === segundo.faltando.join();
  return {
    lojas,
    vencedor,
    segundo,
    economia: mesmosItens ? r2(segundo.total - vencedor.total) : null,
    completo: Boolean(vencedor && vencedor.faltando.length === 0),
  };
}
