-- =====================================================================
-- Cestou · 008: foto do produto
--
-- produtos.imagem_url: URL da foto no CDN da rede (Atacadão: image[0].url da
-- BrowserProductQuery). O robô preenche quando o produto ainda não tem foto
-- (nunca troca uma foto já gravada). A busca do app passa a devolver
-- imagem_url e categoria para os cards.
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008. Pode rodar de novo.
-- =====================================================================

alter table produtos add column if not exists imagem_url text;

-- O tipo de retorno muda (2 colunas novas): precisa recriar a função
drop function if exists cestou_buscar(text, float8, float8, float8, boolean, int);

create function cestou_buscar(
  p_q text, p_lat float8, p_lng float8, p_raio_km float8 default 10,
  p_incluir_fardos boolean default false, p_limite int default 30)
returns table (produto_id uuid, nome text, marca text, gtin text,
               conteudo_qtd numeric, conteudo_un text, por_peso boolean,
               lojas int, menor_preco numeric, menor_preco_ref numeric, un_ref text,
               visto_em timestamptz, imagem_url text, categoria text)
language sql stable security invoker as $$
  with termos as (
    select array_agg('%' || t || '%') as padroes
      from regexp_split_to_table(cestou_sem_acento(trim(p_q)), '\s+') t
     where length(t) >= 2
  ), perto as (
    select l.id from lojas l
     where l.ativa and l.lat is not null
       and cestou_dist_km(p_lat, p_lng, l.lat, l.lng) <= p_raio_km
  )
  select p.id, p.nome, p.marca, p.gtin, p.conteudo_qtd, p.conteudo_un, p.por_peso,
         count(distinct v.loja_id)::int,
         min(v.preco_atual) filter (where not v.so_site),
         min(cestou_preco_ref(v.preco_atual, p.conteudo_qtd, p.conteudo_un)) filter (where not v.so_site),
         case when p.conteudo_un in ('kg','l') or (p.conteudo_un = 'un' and p.conteudo_qtd > 1)
              then p.conteudo_un end,
         max(v.coletado_em),
         p.imagem_url,
         p.categoria
    from produtos p
    cross join termos
    join v_preco_vigente v on v.produto_id = p.id
    join perto           on perto.id = v.loja_id
   where termos.padroes is not null
     and p.nome_busca like all (termos.padroes)
     and (p_incluir_fardos or not p.embalagem_fechada)
   group by p.id
   order by word_similarity(cestou_sem_acento(p_q), p.nome_busca) desc,
            count(distinct v.loja_id) desc,
            min(v.preco_atual) asc
   limit least(p_limite, 100)
$$;

grant execute on function cestou_buscar(text, float8, float8, float8, boolean, int) to anon, authenticated, service_role;
