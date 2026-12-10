import pg from 'pg';
import type { Alvo, ConfigColeta, LinhaPreco, Resumo } from './tipos.js';

// DATABASE_URL = conexão direta do Supabase (Project Settings > Database).
// Use a conexão de sessão (porta 5432): o advisory lock precisa da mesma sessão.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 4,
  // Supabase exige SSL. Para validar o certificado, baixe a CA do painel
  // e troque por { ca: fs.readFileSync('prod-ca-2021.crt', 'utf8') }.
  ssl: process.env.PG_SEM_SSL === '1' ? undefined : { rejectUnauthorized: false },
});

const TRAVA = 726_001; // número fixo do advisory lock do robô

export interface Trava {
  cli: pg.PoolClient;
  alvo: string | null;
}

/**
 * Impede duas coletas do mesmo alvo ao mesmo tempo.
 * Sem alvo (coleta de tudo): trava exclusiva na chave do robô; nada mais roda junto.
 * Com alvo (um seller por job no GitHub Actions): trava COMPARTILHADA na chave do robô
 * (vários sellers rodam juntos, mas não junto com uma coleta de tudo) + trava exclusiva do seller.
 */
export async function tentarTrava(alvo: string | null = null): Promise<Trava | null> {
  const cli = await pool.connect();
  if (!alvo) {
    const { rows } = await cli.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [TRAVA]);
    if (rows[0]?.ok) return { cli, alvo };
    cli.release();
    return null;
  }
  const { rows } = await cli.query<{ ok: boolean }>('select pg_try_advisory_lock_shared($1) as ok', [TRAVA]);
  if (rows[0]?.ok) {
    const r2 = await cli.query<{ ok: boolean }>('select pg_try_advisory_lock($1, hashtext($2)) as ok', [TRAVA, alvo]);
    if (r2.rows[0]?.ok) return { cli, alvo };
    await cli.query('select pg_advisory_unlock_shared($1)', [TRAVA]);
  }
  cli.release();
  return null;
}

export async function liberarTrava(t: Trava): Promise<void> {
  try {
    if (t.alvo) {
      await t.cli.query('select pg_advisory_unlock($1, hashtext($2))', [TRAVA, t.alvo]);
      await t.cli.query('select pg_advisory_unlock_shared($1)', [TRAVA]);
    } else {
      await t.cli.query('select pg_advisory_unlock($1)', [TRAVA]);
    }
  } finally {
    t.cli.release();
  }
}

/** alvo = id_externo_loja (ex.: atacadaobr14): só esse seller. Sem alvo: todos os ativos. */
export async function carregarAlvos(alvo: string | null = null): Promise<Alvo[]> {
  const { rows } = await pool.query<{
    config_id: string;
    rede_id: string;
    slug: string;
    plataforma: string;
    id_externo_loja: string;
    config: ConfigColeta;
    loja_ids: string[];
    nomes: string;
  }>(`
    select c.id as config_id, c.rede_id, r.slug, r.plataforma, c.id_externo_loja, c.config,
           array_agg(l.id) as loja_ids, string_agg(l.nome, ', ' order by l.nome) as nomes
      from coleta_config c
      join redes r on r.id = c.rede_id
      join lojas l on l.rede_id = c.rede_id and l.id_externo_loja = c.id_externo_loja and l.ativa
     where c.ativa and ($1::text is null or c.id_externo_loja = $1)
     group by c.id, r.slug, r.plataforma
     order by r.slug, c.id_externo_loja`, [alvo]);
  return rows.map((r) => ({
    configId: r.config_id,
    redeId: r.rede_id,
    redeSlug: r.slug,
    plataforma: r.plataforma,
    idExternoLoja: r.id_externo_loja,
    lojaIds: r.loja_ids,
    nomeLojas: r.nomes,
    config: r.config,
  }));
}

export interface ResultadoLote {
  novos: number;
  alterados: number;
  iguais: number;
  suspeitos: number;
}

export async function registrar(
  redeId: string,
  lojaIds: string[],
  linhas: LinhaPreco[],
  limiteVariacao = 0.5,
): Promise<ResultadoLote> {
  const { rows } = await pool.query<ResultadoLote>(
    'select * from cestou_registrar_coleta($1, $2::uuid[], $3::jsonb, $4::numeric)',
    [redeId, lojaIds, JSON.stringify(linhas), limiteVariacao],
  );
  await completarCadastro(redeId, linhas);
  return rows[0] ?? { novos: 0, alterados: 0, iguais: 0, suspeitos: 0 };
}

/**
 * Foto e categoria do produto (008): preenche só o que está vazio, nunca troca o que já foi gravado.
 * Casa pelo produtos_rede, como o upsert. Um lote por chamada.
 */
async function completarCadastro(redeId: string, linhas: LinhaPreco[]): Promise<void> {
  const extras = linhas
    .filter((l) => l.imagem_url || l.categoria)
    .map((l) => ({ id: l.id_externo_produto, img: l.imagem_url ?? null, cat: l.categoria ?? null }));
  if (!extras.length) return;
  await pool.query(
    `update produtos p
        set imagem_url = coalesce(p.imagem_url, x.img),
            categoria  = coalesce(p.categoria, x.cat)
       from jsonb_to_recordset($2::jsonb) as x(id text, img text, cat text)
       join produtos_rede pr on pr.rede_id = $1 and pr.id_externo_produto = x.id
      where p.id = pr.produto_id
        and ((p.imagem_url is null and x.img is not null) or (p.categoria is null and x.cat is not null))`,
    [redeId, JSON.stringify(extras)],
  );
}

/** Termos de busca da lista essencial (cesta_itens), do mais importante para o menos. */
export async function carregarTermosCesta(): Promise<string[]> {
  const { rows } = await pool.query<{ termo_busca: string }>(
    `select termo_busca from cesta_itens where ativo
      group by termo_busca order by min(prioridade), termo_busca`,
  );
  return rows.map((r) => r.termo_busca);
}

/** Aceita reportes confirmados (NFC-e, ou 2 usuários com o mesmo preço) e grava como preço. */
export async function processarReportes(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>('select cestou_processar_reportes() as n');
  return rows[0]?.n ?? 0;
}

/**
 * Modo reconferir: produtos da rede que já têm preço em alguma das lojas do alvo
 * (o id_externo_produto é o que a fonte sabe reconsultar). Os mais antigos primeiro.
 */
export async function carregarIdsConhecidos(redeId: string, lojaIds: string[]): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `select pr.id_externo_produto as id
       from produtos_rede pr
       join precos pc on pc.produto_id = pr.produto_id and pc.loja_id = any($2::uuid[])
      where pr.rede_id = $1
      group by pr.id_externo_produto
      order by min(pc.coletado_em)`,
    [redeId, lojaIds],
  );
  return rows.map((r) => r.id);
}

/**
 * Coletas que ficaram "rodando" porque o processo morreu (máquina desligada, job cancelado).
 * Só é chamada por quem segura a trava (do alvo, ou a exclusiva de tudo), então nenhuma delas está de fato rodando.
 * Com alvo, mexe só nas coletas daquele seller: as dos outros jobs em paralelo continuam.
 */
export async function fecharColetasOrfas(alvo: string | null = null): Promise<number> {
  const { rowCount } = await pool.query(
    `update coletas set status = 'falhou', terminada_em = coalesce(terminada_em, now()),
            mensagem = coalesce(mensagem, 'interrompida: o processo terminou antes de fechar a coleta')
      where status = 'rodando' and ($1::text is null or id_externo_loja = $1)`,
    [alvo],
  );
  return rowCount ?? 0;
}

export async function abrirColeta(alvo: Alvo): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'insert into coletas (rede_id, id_externo_loja) values ($1, $2) returning id',
    [alvo.redeId, alvo.idExternoLoja],
  );
  return rows[0].id;
}

export async function fecharColeta(id: number, r: Resumo): Promise<void> {
  await pool.query(
    `update coletas set terminada_em = now(), paginas = $2, itens = $3, novos = $4,
            alterados = $5, iguais = $6, erros = $7, status = $8, mensagem = $9, suspeitos = $10
      where id = $1`,
    [id, r.paginas, r.itens, r.novos, r.alterados, r.iguais, r.erros, r.status, r.mensagem ?? null, r.suspeitos],
  );
}
