-- =====================================================================
-- Cestou · 010: funções das telas novas do app (Início, Lista, Escanear, Loja)
--
--   cestou_lojas_perto       mercados monitorados no raio (Início)
--   cestou_loja_precos       preços de uma filial (tela da loja)
--   cestou_quedas            quedas reais: preço atual x média dos últimos 30 dias (Início)
--   cestou_buscar_departamento chips do Início por departamento (Limpeza, Higiene, Ovos...)
--   cestou_comparar_cesta    lista de compras: melhor preço de cada item em cada filial
--   cestou_reportar_preco    "preço diferente na gôndola": vai para conferência da equipe
--
-- Sem login (fora do MVP): o app manda um id aleatório do aparelho ("dispositivo") só para
-- limitar abuso. Relato anônimo NUNCA muda preço sozinho: cestou_processar_reportes só aceita
-- nota fiscal ou 2 USUÁRIOS logados diferentes; o relato sem usuário fica para a equipe conferir.
--
-- A leitura da NFC-e (tela Escanear) fica no 012.
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008, 009, 010. Pode rodar de novo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Mercados monitorados no raio, do mais perto ao mais longe
-- ---------------------------------------------------------------------
-- precos_hoje: preços vigentes (fora os só do site) coletados hoje, no horário de Brasília (sinal "N preços
-- atualizados hoje no seu raio" do Início).
drop function if exists cestou_lojas_perto(float8, float8, float8);
create function cestou_lojas_perto(p_lat float8, p_lng float8, p_raio_km float8 default 10)
returns table (loja_id uuid, loja text, rede text, endereco text, lat float8, lng float8,
               distancia_km numeric, precos int, atualizado_em timestamptz, precos_hoje int)
language sql stable security invoker as $$
  with perto as (
    select l.id, l.nome, r.nome as rede, l.endereco, l.lat, l.lng,
           cestou_dist_km(p_lat, p_lng, l.lat, l.lng) as dist
      from lojas l join redes r on r.id = l.rede_id
     where l.ativa and l.lat is not null
  )
  select pt.id, pt.nome, pt.rede, pt.endereco, pt.lat, pt.lng, round(pt.dist::numeric, 1),
         (select count(*)::int from v_preco_vigente v where v.loja_id = pt.id and not v.so_site),
         (select max(pc.coletado_em) from precos pc where pc.loja_id = pt.id),
         (select count(*)::int from v_preco_vigente v
           where v.loja_id = pt.id and not v.so_site
             and v.coletado_em >= (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'))
    from perto pt
   where pt.dist <= p_raio_km
   order by pt.dist
$$;

-- ---------------------------------------------------------------------
-- 2) Preços vigentes de uma filial (com filtro opcional por nome)
-- ---------------------------------------------------------------------
create or replace function cestou_loja_precos(p_loja uuid, p_q text default null, p_limite int default 120)
returns table (produto_id uuid, nome text, marca text, conteudo_qtd numeric, conteudo_un text, por_peso boolean,
               imagem_url text, categoria text, preco numeric, preco_ref numeric, un_ref text,
               preco_atacado numeric, qtd_min_atacado int, so_site boolean, horas_desde numeric)
language sql stable security invoker as $$
  with termos as (
    select array_agg('%' || t || '%') as padroes
      from regexp_split_to_table(cestou_sem_acento(trim(coalesce(p_q, ''))), '\s+') t
     where length(t) >= 2
  )
  select p.id, p.nome, p.marca, p.conteudo_qtd, p.conteudo_un, p.por_peso, p.imagem_url, p.categoria,
         v.preco_atual,
         cestou_preco_ref(v.preco_atual, p.conteudo_qtd, p.conteudo_un),
         case when cestou_preco_ref(v.preco_atual, p.conteudo_qtd, p.conteudo_un) is not null then p.conteudo_un end,
         v.preco_atacado, v.qtd_min_atacado, v.so_site,
         round((extract(epoch from now() - v.coletado_em) / 3600)::numeric, 1)
    from v_preco_vigente v
    join lojas l    on l.id = v.loja_id and l.ativa
    join produtos p on p.id = v.produto_id
    cross join termos
   where v.loja_id = p_loja
     and (termos.padroes is null or p.nome_busca like all (termos.padroes))
   order by v.so_site, p.categoria nulls last, p.nome
   limit least(p_limite, 300)
$$;

-- ---------------------------------------------------------------------
-- 3) Quedas reais: preço vigente abaixo da média dos preços registrados nos
--    últimos 30 dias NAQUELA filial (mínimo 2 registros e 3% de queda).
--    Um card por produto: a filial com a maior queda.
-- ---------------------------------------------------------------------
create or replace function cestou_quedas(p_lat float8, p_lng float8, p_raio_km float8 default 10, p_limite int default 12)
returns table (produto_id uuid, nome text, imagem_url text, conteudo_qtd numeric, conteudo_un text, por_peso boolean,
               preco numeric, preco_ref numeric, un_ref text, media numeric, queda_pct numeric,
               loja_id uuid, loja text, distancia_km numeric, horas_desde numeric)
language sql stable security invoker as $$
  with perto as (
    select l.id, l.nome, cestou_dist_km(p_lat, p_lng, l.lat, l.lng) as dist
      from lojas l
     where l.ativa and l.lat is not null and cestou_dist_km(p_lat, p_lng, l.lat, l.lng) <= p_raio_km
  ), media as (
    select h.loja_id, h.produto_id, avg(h.preco_novo) as media, count(*) as n
      from historico_precos h
      join perto pt on pt.id = h.loja_id
     where h.registrado_em > now() - interval '30 days'
     group by h.loja_id, h.produto_id
  ), quedas as (
    select distinct on (v.produto_id)
           v.produto_id, v.preco_atual, round(m.media, 2) as media,
           round((m.media - v.preco_atual) / m.media * 100, 1) as queda_pct,
           v.loja_id, pt.nome as loja, pt.dist, v.coletado_em
      from v_preco_vigente v
      join perto pt on pt.id = v.loja_id
      join media m  on m.loja_id = v.loja_id and m.produto_id = v.produto_id
     where not v.so_site and m.n >= 2 and m.media > 0 and v.preco_atual <= m.media * 0.97
     order by v.produto_id, (m.media - v.preco_atual) / m.media desc, pt.dist
  )
  select p.id, p.nome, p.imagem_url, p.conteudo_qtd, p.conteudo_un, p.por_peso,
         q.preco_atual,
         cestou_preco_ref(q.preco_atual, p.conteudo_qtd, p.conteudo_un),
         case when cestou_preco_ref(q.preco_atual, p.conteudo_qtd, p.conteudo_un) is not null then p.conteudo_un end,
         q.media, q.queda_pct, q.loja_id, q.loja, round(q.dist::numeric, 1),
         round((extract(epoch from now() - q.coletado_em) / 3600)::numeric, 1)
    from quedas q join produtos p on p.id = q.produto_id
   order by q.queda_pct desc, q.dist
   limit least(p_limite, 50)
$$;

-- ---------------------------------------------------------------------
-- 4) Busca por departamento (produtos.categoria: Grãos, Mercearia, Bebidas, Laticínios, Carnes e Frios,
--    Hortifrúti, Limpeza, Higiene, Pet Shop; o robô grava pela prateleira oficial do Atacadão, o 011
--    normaliza os antigos). p_com / p_sem: começos de nome sem acento que o chip quer ou não quer, ex.:
--    "Ovos" = Hortifrúti com {ovo}; "Macarrão" = Mercearia com {macarrao, massa, ...}.
--    Mesmas colunas do cestou_buscar (o app desenha igual).
-- ---------------------------------------------------------------------
drop function if exists cestou_buscar_categorias(text[], float8, float8, float8, int);
create or replace function cestou_buscar_departamento(
  p_departamento text, p_lat float8, p_lng float8, p_raio_km float8 default 10,
  p_com text[] default null, p_sem text[] default null, p_limite int default 60)
returns table (produto_id uuid, nome text, marca text, gtin text,
               conteudo_qtd numeric, conteudo_un text, por_peso boolean,
               lojas int, menor_preco numeric, menor_preco_ref numeric, un_ref text,
               visto_em timestamptz, imagem_url text, categoria text)
language sql stable security invoker as $$
  with perto as (
    select l.id from lojas l
     where l.ativa and l.lat is not null
       and cestou_dist_km(p_lat, p_lng, l.lat, l.lng) <= p_raio_km
  ), com as (
    select array_agg(cestou_sem_acento(trim(x)) || '%') as p from unnest(p_com) x where trim(x) <> ''
  ), sem as (
    select array_agg(cestou_sem_acento(trim(x)) || '%') as p from unnest(p_sem) x where trim(x) <> ''
  )
  select p.id, p.nome, p.marca, p.gtin, p.conteudo_qtd, p.conteudo_un, p.por_peso,
         count(distinct v.loja_id)::int,
         min(v.preco_atual) filter (where not v.so_site),
         min(cestou_preco_ref(v.preco_atual, p.conteudo_qtd, p.conteudo_un)) filter (where not v.so_site),
         case when p.conteudo_un in ('kg','l') or (p.conteudo_un = 'un' and p.conteudo_qtd > 1)
              then p.conteudo_un end,
         max(v.coletado_em), p.imagem_url, p.categoria
    from produtos p
    cross join com cross join sem
    join v_preco_vigente v on v.produto_id = p.id
    join perto             on perto.id = v.loja_id
   where p.categoria = p_departamento
     and (com.p is null or p.nome_busca like any (com.p))
     and (sem.p is null or not (p.nome_busca like any (sem.p)))
     and not p.embalagem_fechada
   group by p.id
   order by min(v.preco_atual) asc
   limit least(p_limite, 100)
$$;

-- ---------------------------------------------------------------------
-- 5) Lista de compras: para cada item e cada filial no raio, o melhor preço vigente.
--    p_itens = [{"i":0,"produto_id":"<uuid>","qtd":2}, {"i":1,"termo":"arroz 5kg","qtd":1}]
--    produto_id: aquele produto. termo: o mais barato da filial cujo nome tem todas as palavras
--    (mesma regra da busca; fardo e "só no site" não entram). Preço com mais de p_max_dias fica fora.
--    Uma linha por (filial, item) encontrado; o app soma, acha o vencedor e mostra o que falta.
-- ---------------------------------------------------------------------
create or replace function cestou_comparar_cesta(
  p_itens jsonb, p_lat float8, p_lng float8, p_raio_km float8 default 10, p_max_dias int default 15)
returns table (loja_id uuid, loja text, rede text, distancia_km numeric, lat float8, lng float8,
               item int, produto_id uuid, produto text, imagem_url text,
               preco numeric, qtd numeric, subtotal numeric, horas_desde numeric)
language sql stable security invoker as $$
  with itens as (
    select (x->>'i')::int as i,
           case when x->>'produto_id' ~ '^[0-9a-fA-F-]{36}$' then (x->>'produto_id')::uuid end as pid,
           (select array_agg('%' || t || '%')
              from regexp_split_to_table(cestou_sem_acento(trim(coalesce(x->>'termo', ''))), '\s+') t
             where length(t) >= 2) as padroes,
           least(greatest(coalesce((x->>'qtd')::numeric, 1), 0.001), 999) as qtd
      from jsonb_array_elements(case when jsonb_typeof(p_itens) = 'array' then p_itens else '[]'::jsonb end) x
     limit 60
  ), perto as (
    select l.id, l.nome, r.nome as rede, l.lat, l.lng, cestou_dist_km(p_lat, p_lng, l.lat, l.lng) as dist
      from lojas l join redes r on r.id = l.rede_id
     where l.ativa and l.lat is not null and cestou_dist_km(p_lat, p_lng, l.lat, l.lng) <= p_raio_km
  ), vig as (
    select v.loja_id, v.produto_id, v.preco_atual, v.coletado_em
      from v_preco_vigente v
      join perto pt on pt.id = v.loja_id
     where not v.so_site and v.coletado_em > now() - make_interval(days => p_max_dias)
  ), cand as (
    select it.i, v.loja_id, v.produto_id, v.preco_atual, v.coletado_em, it.qtd
      from itens it join vig v on v.produto_id = it.pid
    union all
    select it.i, v.loja_id, v.produto_id, v.preco_atual, v.coletado_em, it.qtd
      from itens it
      join produtos p on it.pid is null and it.padroes is not null and not p.embalagem_fechada
                     and p.nome_busca like all (it.padroes)
      join vig v on v.produto_id = p.id
  ), melhor as (
    select distinct on (c.loja_id, c.i) c.*
      from cand c
     order by c.loja_id, c.i, c.preco_atual, c.coletado_em desc
  )
  select pt.id, pt.nome, pt.rede, round(pt.dist::numeric, 1), pt.lat, pt.lng,
         m.i, p.id, p.nome, p.imagem_url,
         m.preco_atual, m.qtd, round(m.preco_atual * m.qtd, 2),
         round((extract(epoch from now() - m.coletado_em) / 3600)::numeric, 1)
    from melhor m
    join perto pt   on pt.id = m.loja_id
    join produtos p on p.id = m.produto_id
   order by pt.dist, m.i
$$;

-- ---------------------------------------------------------------------
-- 7) "Preço diferente na gôndola": relato sem login, para a equipe conferir.
-- ---------------------------------------------------------------------
alter table reportes_preco add column if not exists dispositivo uuid;

create or replace function cestou_reportar_preco(
  p_loja uuid, p_produto uuid, p_preco numeric, p_dispositivo uuid, p_obs text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_dispositivo is null then raise exception 'Aparelho não identificado.'; end if;
  if p_preco is null or p_preco <= 0 or p_preco > 10000 then raise exception 'Preço inválido.'; end if;
  if not exists (select 1 from lojas where id = p_loja and ativa) then raise exception 'Loja não encontrada.'; end if;
  if not exists (select 1 from produtos where id = p_produto) then raise exception 'Produto não encontrado.'; end if;
  if (select count(*) from reportes_preco
       where dispositivo = p_dispositivo and criado_em > now() - interval '1 day') >= 20 then
    raise exception 'Limite de 20 relatos por dia neste aparelho.';
  end if;
  if exists (select 1 from reportes_preco
              where dispositivo = p_dispositivo and loja_id = p_loja and produto_id = p_produto
                and criado_em > now() - interval '6 hours') then
    raise exception 'Você já relatou este produto nesta loja há pouco.';
  end if;
  insert into reportes_preco (origem, loja_id, produto_id, preco_visto, descricao, dispositivo, usuario_id)
  values ('divergencia', p_loja, p_produto, round(p_preco, 2), left(nullif(trim(p_obs), ''), 200),
          p_dispositivo, cestou_usuario_atual());
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke execute on function cestou_reportar_preco(uuid, uuid, numeric, uuid, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function cestou_lojas_perto(float8, float8, float8) to anon, authenticated';
    execute 'grant execute on function cestou_loja_precos(uuid, text, int) to anon, authenticated';
    execute 'grant execute on function cestou_quedas(float8, float8, float8, int) to anon, authenticated';
    execute 'grant execute on function cestou_buscar_departamento(text, float8, float8, float8, text[], text[], int) to anon, authenticated';
    execute 'grant execute on function cestou_comparar_cesta(jsonb, float8, float8, float8, int) to anon, authenticated';
    execute 'grant execute on function cestou_reportar_preco(uuid, uuid, numeric, uuid, text) to anon, authenticated';
  end if;
end $$;
