import {
  abrirColeta, carregarAlvos, carregarTermosCesta, fecharColeta, liberarTrava, processarReportes, registrar, tentarTrava,
} from './db.js';
import { criarFonte } from './fontes/index.js';
import { Bloqueado } from './http.js';
import { paraLinha } from './normalizar.js';
import type { Alvo, LinhaPreco, PaginaColetada, Resumo } from './tipos.js';

const LOTE = 200;               // itens por chamada ao banco
const MAX_ERROS_SEGUIDOS = 5;   // desiste do alvo depois disso

export async function rodarColeta(): Promise<Resumo[]> {
  const trava = await tentarTrava();
  if (!trava) {
    console.log('[robô] outra coleta já está rodando, saindo.');
    return [];
  }
  const t0 = Date.now();
  try {
    const alvos = await carregarAlvos();
    const termosCesta = alvos.some((a) => a.config.usarCesta) ? await carregarTermosCesta() : [];
    console.log(
      `[robô] início ${new Date().toISOString()}: ${alvos.length} alvo(s), ${termosCesta.length} termo(s) da cesta`,
    );

    // Redes diferentes rodam em paralelo; dentro da mesma rede, uma loja por vez.
    const porRede = new Map<string, Alvo[]>();
    for (const a of alvos) porRede.set(a.redeSlug, [...(porRede.get(a.redeSlug) ?? []), a]);
    const grupos = await Promise.all(
      [...porRede.values()].map(async (lista) => {
        const out: Resumo[] = [];
        for (const a of lista) out.push(await coletarAlvo(a, termosCesta));
        return out;
      }),
    );
    const resumos = grupos.flat();
    imprimirResumo(resumos, Date.now() - t0);
    const aceitos = await processarReportes().catch((e) => {
      console.error('[robô] falha ao processar reportes', e);
      return 0;
    });
    console.log(`[robô] reportes de usuários aceitos: ${aceitos}`);
    return resumos;
  } finally {
    await liberarTrava(trava);
  }
}

/** Consultas do alvo: as da config (maxPaginas) + termos da cesta (poucas páginas: busca específica). */
function montarConsultas(alvo: Alvo, termosCesta: string[]): { termo: string; maxPaginas: number }[] {
  const c = alvo.config;
  const out = new Map<string, number>();
  for (const t of c.consultas ?? []) out.set(t, c.maxPaginas ?? 50);
  if (c.usarCesta) for (const t of termosCesta) if (!out.has(t)) out.set(t, c.maxPaginasCesta ?? 2);
  return [...out].map(([termo, maxPaginas]) => ({ termo, maxPaginas }));
}

async function coletarAlvo(alvo: Alvo, termosCesta: string[]): Promise<Resumo> {
  const r: Resumo = {
    alvo: `${alvo.redeSlug} · ${alvo.nomeLojas}`,
    paginas: 0, itens: 0, novos: 0, alterados: 0, iguais: 0, suspeitos: 0, erros: 0, ms: 0, status: 'ok',
  };
  const t0 = Date.now();
  const coletaId = await abrirColeta(alvo);
  const vistos = new Set<string>();
  let buffer: LinhaPreco[] = [];

  const descarregar = async () => {
    if (!buffer.length) return;
    const lote = buffer;
    buffer = [];
    const res = await registrar(alvo.redeId, alvo.lojaIds, lote, alvo.config.limiteVariacao ?? 0.5);
    r.novos += res.novos;
    r.alterados += res.alterados;
    r.iguais += res.iguais;
    r.suspeitos += res.suspeitos;
  };

  try {
    const fonte = criarFonte(alvo);
    await fonte.preparar?.();
    let errosSeguidos = 0;

    for (const { termo: consulta, maxPaginas } of montarConsultas(alvo, termosCesta)) {
      for (let p = 0; p < maxPaginas; p++) {
        let pagina: PaginaColetada;
        try {
          pagina = await fonte.coletarPagina(consulta, p);
          errosSeguidos = 0;
        } catch (e) {
          if (e instanceof Bloqueado) throw e;
          r.erros++;
          errosSeguidos++;
          console.warn(`[robô] ${r.alvo} "${consulta}" pág. ${p}: ${(e as Error).message}`);
          if (errosSeguidos >= MAX_ERROS_SEGUIDOS) throw new Error(`${MAX_ERROS_SEGUIDOS} erros seguidos`);
          break; // pula para a próxima consulta
        }
        r.paginas++;
        for (const o of pagina.ofertas) {
          if (vistos.has(o.idExternoProduto)) continue; // mesmo item em duas buscas
          vistos.add(o.idExternoProduto);
          const linha = paraLinha(o);
          if (linha) {
            buffer.push(linha);
            r.itens++;
          }
        }
        if (buffer.length >= LOTE) await descarregar();
        if (!pagina.temMais) break;
      }
    }
    await descarregar();
    if (r.erros) r.status = 'parcial';
  } catch (e) {
    r.status = e instanceof Bloqueado ? 'bloqueado' : 'falhou';
    r.mensagem = (e as Error).message;
    r.erros++;
    await descarregar().catch((err) => console.error('[robô] falha ao salvar lote final', err));
  }

  r.ms = Date.now() - t0;
  await fecharColeta(coletaId, r).catch((err) => console.error('[robô] falha ao fechar log', err));
  return r;
}

function imprimirResumo(resumos: Resumo[], ms: number) {
  console.log(`[robô] fim em ${(ms / 1000).toFixed(0)}s`);
  console.table(
    resumos.map((r) => ({
      alvo: r.alvo,
      status: r.status,
      paginas: r.paginas,
      itens: r.itens,
      novos: r.novos,
      mudaram: r.alterados,
      iguais: r.iguais,
      quarentena: r.suspeitos,
      erros: r.erros,
      seg: Math.round(r.ms / 1000),
      obs: r.mensagem ?? '',
    })),
  );
}
