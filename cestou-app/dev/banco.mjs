// Postgres embutido (PGlite) com os SQL reais do robô, para o servidor de demonstração e os testes.
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PASTA_SQL = resolve(fileURLToPath(new URL('../../cestou-robo/cestou-robo/sql', import.meta.url)));

/**
 * Banco com 001, 003, 004, 005; depois `semear(db)` (dados de exemplo, opcional); depois 007 a 017.
 * O 006 e o 002 (lojas e configs reais) não entram.
 */
export async function criarBanco({ semear } = {}) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  // Papéis do Supabase: os GRANTs do 007/010/012 precisam deles
  await db.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin;');
  for (const f of ['001_schema.sql', '003_cesta_quarentena_reportes.sql', '004_seed_cesta.sql', '005_busca_ranking.sql']) {
    await db.exec(await readFile(join(PASTA_SQL, f), 'utf8'));
  }
  if (semear) await semear(db);
  for (const f of ['007_permissoes.sql', '008_imagem_produto.sql', '009_so_atacado.sql', '010_app_telas.sql', '011_departamentos.sql', '012_nfce.sql',
    '013_rede_cnpj_raiz.sql', '014_lojas_piloto_2.sql', '015_nomes_busca.sql', '016_coord_lojas_piloto_2.sql', '017_juntar_lojas_revisao.sql']) {
    await db.exec(await readFile(join(PASTA_SQL, f), 'utf8'));
  }
  return db;
}
