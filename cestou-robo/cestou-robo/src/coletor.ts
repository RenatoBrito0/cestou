import {
  abrirColeta, carregarAlvos, carregarIdsConhecidos, fecharColeta, fecharColetasOrfas, liberarTrava,
  processarReportes, registrar, tentarTrava,
} from './db.js';
import { criarFonte } from './fontes/index.js';
import { Bloqueado } from './http.js';
import { paraLinha } from './normalizar.js';
import type { Alvo, Fonte, LinhaPreco, OfertaColetada, PaginaColetada, Resumo } from './tipos.js';

const LOTE = 30;                // itens por chamada ao banco (pequeno: os dados aparecem logo e
                                // um processo interrompido perde pouco)
const MAX_ERROS_SEGUIDOS = 5;   // desiste do alvo depois disso

/** completa: percorre as consultas do alvo (Atacadão: prateleiras oficiais). reconferir: só o preço dos produtos já conhecidos. */
export type ModoColeta = 'completa' | 'reconferir';

/** alvo = um seller só (id_externo_loja), usado pelo GitHub Actions para dividir a coleta por filial. */
export async function rodarColeta(modo: ModoColeta = 'completa', alvo: string | null = null): Promise<Resumo[]> {
  const trava = await tentarTrava(alvo);
  if (!trava) {
    console.log(`[robô] outra coleta ${alvo ? `de ${alvo} (ou de tudo) ` : ''}já está rodando, saindo.`);
    return [];
  }
  const t0 = Date.now();
  try {
    const orfas = await fecharColetasOrfas(alvo);
    if (orfas) console.log(`[robô] ${orfas} coleta(s) interrompida(s) antes marcada(s) como "falhou"`);
    const alvos = await carregarAlvos(alvo);
    if (alvo && !alvos.length) console.log(`[robô] alvo ${alvo}: sem config ativa com loja ativa, nada a coletar`);
    console.log(`[robô] início ${new Date().toISOString()} (modo ${modo}): ${alvos.length} alvo(s)`);

    // Redes diferentes rodam em paralelo; dentro da mesma rede, uma loja por vez.
    const porRede = new Map<string, Alvo[]>();
    for (const a of alvos) porRede.set(a.redeSlug, [...(porRede.get(a.redeSlug) ?? []), a]);
    const grupos = await Promise.all(
      [...porRede.values()].map(async (lista) => {
        const out: Resumo[] = [];
        for (const a of lista) out.push(await coletarAlvo(a, modo));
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

/** Consultas do alvo: as da config; se ela não lista nenhuma, as padrão da fonte (Atacadão: prateleiras oficiais). */
export function montarConsultas(alvo: Alvo, fonte: Fonte): { termo: string; maxPaginas: number }[] {
  const c = alvo.config;
  const lista = c.consultas?.length ? c.consultas : fonte.consultasPadrao ?? [];
  return [...new Set(lista)].map((termo) => ({ termo, maxPaginas: c.maxPaginas ?? 50 }));
}

/**
 * Modo reconferir: pede o preço atual de cada produto já conhecido, um por vez, e entrega as ofertas
 * a `aoOfertar`. Mesmas regras da coleta normal: bloqueio (401/403) para tudo; 5 erros seguidos, desiste.
 */
export async function reconferirIds(
  fonte: Fonte,
  ids: string[],
  aoOfertar: (o: OfertaColetada) => Promise<void>,
): Promise<{ consultas: number; erros: number }> {
  let consultas = 0;
  let erros = 0;
  let errosSeguidos = 0;
  for (const id of ids) {
    consultas++;
    let o: OfertaColetada | null;
    try {
      o = await fonte.reconferirProduto!(id);
      errosSeguidos = 0;
    } catch (e) {
      if (e instanceof Bloqueado) throw e;
      erros++;
      errosSeguidos++;
      console.warn(`[robô] reconferir ${id}: ${(e as Error).message}`);
      if (errosSeguidos >= MAX_ERROS_SEGUIDOS) throw new Error(`${MAX_ERROS_SEGUIDOS} erros seguidos`);
      continue;
    }
    if (o) await aoOfertar(o);
  }
  return { consultas, erros };
}

async function coletarAlvo(alvo: Alvo, modo: ModoColeta): Promise<Resumo> {
  const r: Resumo = {
    alvo: `${alvo.redeSlug} · ${alvo.nomeLojas}${modo === 'reconferir' ? ' (reconferir)' : ''}`,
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

    if (modo === 'reconferir') {
      if (!fonte.reconferirProduto) {
        r.mensagem = 'reconferir não suportado por esta fonte: pulada';
      } else {
        const ids = await carregarIdsConhecidos(alvo.redeId, alvo.lojaIds);
        if (!ids.length) r.mensagem = 'nada para reconferir: rode a coleta completa antes';
        console.log(`[robô] ${r.alvo}: reconferindo ${ids.length} produto(s)`);
        const res = await reconferirIds(fonte, ids, async (o) => {
          const linha = paraLinha(o);
          if (!linha) return;
          buffer.push(linha);
          r.itens++;
          if (buffer.length >= LOTE) await descarregar();
        });
        r.paginas += res.consultas;
        r.erros += res.erros;
      }
    }

    for (const { termo: consulta, maxPaginas } of modo === 'completa' ? montarConsultas(alvo, fonte) : []) {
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
          const linha = paraLinha(o);
          // mesmo produto em duas prateleiras: pelo SKU da rede e, se houver, pelo EAN
          const chaves = [`id:${o.idExternoProduto}`, ...(linha?.gtin ? [`ean:${linha.gtin}`] : [])];
          if (chaves.some((k) => vistos.has(k))) continue;
          chaves.forEach((k) => vistos.add(k));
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
