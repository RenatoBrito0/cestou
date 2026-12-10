/**
 * Depois de uma coleta: sugere quais produtos coletados valem como cada item
 * da cesta e mostra o que falta revisar.
 *   npm run sugerir
 * Aprovar/rejeitar: Supabase > Table Editor > cesta_equivalencias, filtro
 * status = pendente, trocar para 'aprovado' ou 'rejeitado'.
 */
import 'dotenv/config';
import { pool } from './db.js';

try {
  const { rows: [{ n }] } = await pool.query<{ n: number }>('select cestou_sugerir_equivalencias() as n');
  console.log(`${n} sugestão(ões) nova(s)\n`);

  const { rows: pendentes } = await pool.query(`
    select e.cesta_codigo as item, p.nome as produto, p.conteudo_qtd as qtd, p.conteudo_un as un,
           round(e.score::numeric, 2) as score
      from cesta_equivalencias e join produtos p on p.id = e.produto_id
     where e.status = 'pendente'
     order by e.cesta_codigo, e.score desc
     limit 300`);
  if (pendentes.length) console.table(pendentes);

  const { rows: cobertura } = await pool.query(`
    select ci.prioridade,
           count(*) as itens,
           count(*) filter (where exists (select 1 from cesta_equivalencias e
                                           where e.cesta_codigo = ci.codigo and e.status = 'aprovado')) as com_produto
      from cesta_itens ci where ci.ativo
     group by ci.prioridade order by ci.prioridade`);
  console.log('\nCobertura da cesta (itens com ao menos um produto aprovado):');
  console.table(cobertura);

  const { rows: semNada } = await pool.query(`
    select ci.codigo, ci.termo_busca from cesta_itens ci
     where ci.ativo and not exists (select 1 from cesta_equivalencias e where e.cesta_codigo = ci.codigo)
     order by ci.prioridade, ci.codigo limit 50`);
  if (semNada.length) {
    console.log('\nSem nenhuma sugestão (termo de busca ruim, ou a rede não vende/não tem no site):');
    console.table(semNada);
  }
} finally {
  await pool.end();
}
