-- =====================================================================
-- Cestou · 005: Busca + Ranking por filial + Histórico + preços manuais
-- Rode depois do 003. Idempotente.
--
-- O app (sem login, chave anon) usa só estas 3 funções via supabase.rpc:
--   cestou_buscar(q, lat, lng, raio_km)        -> lista de produtos
--   cestou_ranking(produto_id, lat, lng, raio) -> filiais do mais barato ao mais caro
--   cestou_historico(produto_id, loja_id, dias)-> pontos do gráfico
-- =====================================================================

-- ---------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------
-- Distância em km (haversine). Para dezenas/centenas de filiais não precisa PostGIS.
create or replace function cestou_dist_km(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
returns float8 language sql immutable parallel safe as $$
  select 6371.0 * 2 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2) +
           cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Preço proporcional: R$/kg, R$/L ou R$/un (ovos 30 un -> preço por ovo).
create or replace function cestou_preco_ref(preco numeric, qtd numeric, un text)
returns numeric language sql immutable parallel safe as $$
  select case when qtd > 0 and un in ('kg','l') then round(preco / qtd, 2)
              when qtd > 1 and un = 'un'        then round(preco / qtd, 2)
         end
$$;

-- Mesmo código do codigoInterno() do robô (src/normalizar.ts), para o preço
-- anotado à mão cair no mesmo produto que o site: "Tomate Italiano kg" -> CST-TOMATE-ITALIANO
create or replace function cestou_codigo_interno(nome text, por_peso boolean)
returns text language sql immutable as $$
  select 'CST-' || coalesce(nullif(replace(trim(regexp_replace(regexp_replace(regexp_replace(
           case when por_peso
                then regexp_replace(upper(cestou_sem_acento(nome)), '\m\d+([.,]\d+)?\s*(KG|G|GR|GRS)\M', ' ', 'g')
                else upper(cestou_sem_acento(nome)) end,
           '[^A-Z0-9]+', ' ', 'g'),
           '\m(UN|UND|UNID|UNIDADE|KG|KILO|QUILO|GRANEL|BANDEJA|BDJ|APROX|APROXIMADAMENTE|PCT|PACOTE|CADA|POR|PESO|VARIAVEL|AO|O|A|DE|DA|DO)\M',
           ' ', 'g'),
           '\s+', ' ', 'g')), ' ', '-'), ''), 'SEM-NOME')
$$;

-- ---------------------------------------------------------------------
-- Busca por nome: coluna sem acento + índice trigram (ILIKE rápido)
-- embalagem_fechada: fardo/pack de bebida. Regra: a busca padrão só mostra varejo.
-- ---------------------------------------------------------------------
alter table produtos add column if not exists nome_busca text
  generated always as (cestou_sem_acento(nome)) stored;
alter table produtos add column if not exists embalagem_fechada boolean
  generated always as (
    cestou_sem_acento(nome) ~ '\m(fardo|caixa fechada|cx fechada|pack|engradado)\M'
    or cestou_sem_acento(nome) ~ '\m\d+\s*x\s*\d+([.,]\d+)?\s*(ml|l|lt)\M'
  ) stored;
create index if not exists produtos_nome_busca_trgm on produtos using gin (nome_busca gin_trgm_ops);
create index if not exists lojas_ativas_geo on lojas (lat, lng) where ativa;

-- ---------------------------------------------------------------------
-- Preço vigente de cada produto em cada filial (uma linha por loja+produto)
--  * prova de loja (nota, usuário, manual, lojista) dos últimos 3 dias vence o site;
--  * depois, o mais recente;
--  * promoção vencida (promo_ate no passado) sai até a próxima coleta.
-- ---------------------------------------------------------------------
-- ATENÇÃO: o 009 refaz esta view com "not so_atacado". Se rodar o 005 de novo, rode o 009 depois.
create or replace view v_preco_vigente with (security_invoker = true) as
select distinct on (pc.loja_id, pc.produto_id) pc.*
  from precos pc
 where pc.disponivel
   and (pc.promo_ate is null or pc.promo_ate >= now())
 order by pc.loja_id, pc.produto_id,
          (pc.fonte <> 'site' and pc.coletado_em > now() - interval '3 days') desc,
          pc.coletado_em desc;

-- v_cesta_loja passa a usar a mesma regra (mesmas colunas do 003)
create or replace view v_cesta_loja with (security_invoker = true) as
with candidatos as (
  select ci.codigo as cesta_codigo, ci.nome as item, r.loja_id, r.produto_id, pr.nome as produto,
         r.fonte, r.preco_atual, r.coletado_em,
         (pr.conteudo_qtd > 0 and pr.conteudo_un = ci.ref_un) as normalizado,
         case when pr.conteudo_qtd > 0 and pr.conteudo_un = ci.ref_un
              then round(r.preco_atual / pr.conteudo_qtd * ci.ref_qtd, 2)
              else r.preco_atual end as preco_ref
    from cesta_equivalencias e
    join cesta_itens ci     on ci.codigo = e.cesta_codigo and ci.ativo
    join produtos pr        on pr.id = e.produto_id
    join v_preco_vigente r  on r.produto_id = e.produto_id
   where e.status = 'aprovado'
)
select distinct on (cesta_codigo, loja_id) *
  from candidatos
 order by cesta_codigo, loja_id, preco_ref, coletado_em desc;

-- ---------------------------------------------------------------------
-- 1) BUSCA: produtos com preço em alguma filial dentro do raio.
--    Todas as palavras precisam aparecer no nome ("arroz 5kg" acha
--    "Arroz Tipo 1 Camil 5kg"). Ordena por relevância e nº de lojas.
--   select * from cestou_buscar('arroz 5kg', -15.8197, -48.1083, 10);
-- ---------------------------------------------------------------------
create or replace function cestou_buscar(
  p_q text, p_lat float8, p_lng float8, p_raio_km float8 default 10,
  p_incluir_fardos boolean default false, p_limite int default 30)
returns table (produto_id uuid, nome text, marca text, gtin text,
               conteudo_qtd numeric, conteudo_un text, por_peso boolean,
               lojas int, menor_preco numeric, menor_preco_ref numeric, un_ref text,
               visto_em timestamptz)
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
         max(v.coletado_em)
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

-- ---------------------------------------------------------------------
-- 2) RANKING POR FILIAL de um produto.
--    Preço exclusivo do e-commerce (so_site) não vale na loja física:
--    vai para o fim da lista, sem selo "Mais barato" e fora da diferença.
--   select * from cestou_ranking('<produto_id>', -15.8197, -48.1083, 10);
-- ---------------------------------------------------------------------
create or replace function cestou_ranking(
  p_produto uuid, p_lat float8, p_lng float8, p_raio_km float8 default 10)
returns table (posicao int, loja_id uuid, loja text, rede text, endereco text,
               lat float8, lng float8, distancia_km numeric,
               preco numeric, preco_ref numeric, un_ref text,
               preco_atacado numeric, qtd_min_atacado int, limite_maximo_unidades int,
               preco_lista numeric, promo_ate timestamptz, so_site boolean,
               fonte text, visto_em timestamptz, horas_desde numeric,
               mais_barato boolean, diff_reais numeric, diff_pct numeric)
language sql stable security invoker as $$
  with base as (
    select l.id as loja_id, l.nome as loja, rd.nome as rede, l.endereco, l.lat, l.lng,
           cestou_dist_km(p_lat, p_lng, l.lat, l.lng) as dist,
           v.preco_atual, v.preco_atacado, v.qtd_min_atacado, v.limite_maximo_unidades,
           v.preco_lista, v.promo_ate, v.so_site, v.fonte, v.coletado_em,
           p.conteudo_qtd, p.conteudo_un
      from v_preco_vigente v
      join lojas l     on l.id = v.loja_id and l.ativa and l.lat is not null
      join redes rd    on rd.id = l.rede_id
      join produtos p  on p.id = v.produto_id
     where v.produto_id = p_produto
  ), perto as (
    select b.*, min(b.preco_atual) filter (where not b.so_site) over () as melhor
      from base b
     where b.dist <= p_raio_km
  )
  select (row_number() over (order by so_site, preco_atual, dist))::int,
         loja_id, loja, rede, endereco, lat, lng, round(dist::numeric, 1),
         preco_atual,
         cestou_preco_ref(preco_atual, conteudo_qtd, conteudo_un),
         case when cestou_preco_ref(preco_atual, conteudo_qtd, conteudo_un) is not null then conteudo_un end,
         preco_atacado, qtd_min_atacado, limite_maximo_unidades,
         preco_lista, promo_ate, so_site, fonte, coletado_em,
         round((extract(epoch from now() - coletado_em) / 3600)::numeric, 1),
         (not so_site and preco_atual = melhor),
         case when not so_site then round(preco_atual - melhor, 2) end,
         case when not so_site and melhor > 0 then round((preco_atual / melhor - 1) * 100, 1) end
    from perto
   order by 1
$$;

-- ---------------------------------------------------------------------
-- 3) HISTÓRICO de um produto numa filial (gráfico de 30 dias).
--    Inclui o último preço ANTES da janela, para o gráfico começar no nível certo.
--    O app desenha em degraus (o preço vale até a próxima mudança).
--   select * from cestou_historico('<produto_id>', '<loja_id>', 30);
-- ---------------------------------------------------------------------
create or replace function cestou_historico(p_produto uuid, p_loja uuid, p_dias int default 30)
returns table (registrado_em timestamptz, preco numeric, fonte text)
language sql stable security invoker as $$
  (select greatest(h.registrado_em, now() - make_interval(days => p_dias)), h.preco_novo, h.fonte
     from historico_precos h
    where h.produto_id = p_produto and h.loja_id = p_loja
      and h.registrado_em < now() - make_interval(days => p_dias)
    order by h.registrado_em desc
    limit 1)
  union all
  (select h.registrado_em, h.preco_novo, h.fonte
     from historico_precos h
    where h.produto_id = p_produto and h.loja_id = p_loja
      and h.registrado_em >= now() - make_interval(days => least(p_dias, 365))
    order by h.registrado_em)
  order by 1
$$;

-- ---------------------------------------------------------------------
-- 4) PREÇOS MANUAIS (Supercei, Primor, São Jorge...): vocês inserem uma
--    linha em precos_manuais (Table Editor, ou importando CSV) e o trigger
--    acha/cria o produto e grava em precos com fonte = 'manual'.
--    Com EAN (código de barras) o produto casa com o do Atacadão/Super Adega.
-- ---------------------------------------------------------------------
create table if not exists precos_manuais (
  id          bigint generated always as identity primary key,
  loja_id     uuid not null references lojas(id) on delete cascade,
  gtin        text,                          -- código de barras (recomendado)
  nome        text,                          -- obrigatório se não tiver EAN
  preco       numeric(10,2) not null check (preco > 0),
  por_peso    boolean not null default false,
  preco_atacado   numeric(10,2),
  qtd_min_atacado integer,
  visto_em    timestamptz not null default now(),
  anotado_por text,                          -- 'Renato', 'Ítalo'
  produto_id  uuid references produtos(id),  -- preenchido pelo trigger
  criado_em   timestamptz not null default now()
);

create or replace function trg_precos_manuais() returns trigger
language plpgsql as $$
declare
  v_gtin text := cestou_gtin14(new.gtin);
  v_cod  text;
begin
  if v_gtin is null and coalesce(trim(new.nome), '') = '' then
    raise exception 'informe o EAN (válido) ou o nome do produto';
  end if;
  if v_gtin is not null then
    select id into new.produto_id from produtos where gtin = v_gtin;
  else
    v_cod := cestou_codigo_interno(new.nome, new.por_peso);
    select id into new.produto_id from produtos where codigo_interno = v_cod;
  end if;
  if new.produto_id is null then
    if coalesce(trim(new.nome), '') = '' then
      raise exception 'EAN % ainda não existe no banco: informe também o nome', v_gtin;
    end if;
    insert into produtos (gtin, codigo_interno, nome, unidade, por_peso, revisar, conteudo_qtd, conteudo_un)
    values (v_gtin, v_cod, trim(new.nome), case when new.por_peso then 'KG' else 'UN' end,
            new.por_peso, v_gtin is null,
            case when new.por_peso then 1 end, case when new.por_peso then 'kg' end)
    returning id into new.produto_id;
  end if;

  insert into precos (loja_id, produto_id, fonte, preco_atual, preco_atacado, qtd_min_atacado, coletado_em)
  values (new.loja_id, new.produto_id, 'manual', new.preco,
          case when new.preco_atacado < new.preco and new.qtd_min_atacado > 1 then new.preco_atacado end,
          case when new.preco_atacado < new.preco and new.qtd_min_atacado > 1 then new.qtd_min_atacado end,
          new.visto_em)
  on conflict (loja_id, produto_id, fonte) do update
    set preco_atual = excluded.preco_atual, preco_atacado = excluded.preco_atacado,
        qtd_min_atacado = excluded.qtd_min_atacado, coletado_em = excluded.coletado_em, disponivel = true
    where precos.coletado_em <= excluded.coletado_em;   -- anotação antiga não sobrescreve nova
  return new;
end $$;

drop trigger if exists precos_manuais_ins on precos_manuais;
create trigger precos_manuais_ins before insert on precos_manuais
  for each row execute function trg_precos_manuais();

-- ---------------------------------------------------------------------
-- RLS / permissões: app anônimo só lê e chama as 3 funções de consulta.
-- ---------------------------------------------------------------------
alter table precos_manuais enable row level security;   -- sem policy: só o painel/SQL (service role)

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function cestou_buscar(text, float8, float8, float8, boolean, int) to anon, authenticated';
    execute 'grant execute on function cestou_ranking(uuid, float8, float8, float8) to anon, authenticated';
    execute 'grant execute on function cestou_historico(uuid, uuid, int) to anon, authenticated';
  end if;
end $$;
