// Buscas recentes (só neste aparelho): aparecem primeiro na "Busca rápida" do Início.
const CHAVE = 'cestou.recentes.v1';
const MAX = 5;

const normal = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function carregar(armazem = globalThis.localStorage) {
  try {
    const l = JSON.parse(armazem?.getItem(CHAVE) ?? '[]');
    return Array.isArray(l) ? l.filter((x) => typeof x === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** Põe a busca no topo (sem repetir "Café" e "cafe") e guarda as 5 últimas. */
export function registrar(q, armazem = globalThis.localStorage) {
  const termo = String(q ?? '').replace(/\s+/g, ' ').trim();
  if (termo.length < 2) return carregar(armazem);
  const lista = [termo, ...carregar(armazem).filter((x) => normal(x) !== normal(termo))].slice(0, MAX);
  try { armazem?.setItem(CHAVE, JSON.stringify(lista)); } catch { /* armazenamento cheio ou bloqueado */ }
  return lista;
}

/** Chips da Busca rápida: recentes primeiro, depois os atalhos fixos que não repetem uma recente. */
export function chipsBuscaRapida(recentes, atalhos, max = 14) {
  const usadas = new Set(recentes.map(normal));
  return [
    ...recentes.map((q) => ({ rotulo: q, q, recente: true })),
    ...atalhos.filter((c) => !(c.q && usadas.has(normal(c.q)))),
  ].slice(0, max);
}
