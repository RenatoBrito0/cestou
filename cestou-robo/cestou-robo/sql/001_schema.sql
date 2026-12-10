-- =====================================================================
-- Cestou · Esquema de preços (PostgreSQL / Supabase)
-- Rede -> Loja física -> Preço por produto, com histórico automático.
-- Rode no SQL Editor do Supabase (ou psql) uma única vez.
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------
-- Redes (Atacadão, Super Adega, ...)
-- ---------------------------------------------------------------------
create table if not exists redes (
  id          uuid primary key default gen_random_uuid(),
  slug        text unique not null,               -- 'atacadao', 'super-adega'
  nome        text not null,
  plataforma  text not null default 'json'        -- 'vtex' | 'json' (adaptador do robô)
              check (plataforma in ('vtex','json','manual')),
  site        text,
  criado_em   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Lojas físicas. Cada filial é separada (regra do Cestou).
-- id_externo_loja = como o site identifica a loja/região de preço
-- (sales channel, regionId, sellerId, storeId...). Duas filiais que
-- dividem a mesma região de preço podem ter o mesmo id_externo_loja:
-- o robô coleta uma vez e grava para as duas.
-- ---------------------------------------------------------------------
create table if not exists lojas (
  id               uuid primary key default gen_random_uuid(),
  rede_id          uuid not null references redes(id),
  id_externo_loja  text not null,
  nome             text not null,                  -- 'Atacadão Ceilândia'
  tipo             text not null default 'fisica' check (tipo in ('fisica','online')),
  cnpj             varchar(14),                    -- liga a loja às NFC-e lidas pelos usuários
  endereco         text,
  cep              varchar(8),
  cidade           text,
  uf               char(2),
  lat              double precision,
  lng              double precision,
  ativa            boolean not null default true,
  criado_em        timestamptz not null default now()
);
create index if not exists lojas_rede_externo on lojas (rede_id, id_externo_loja);
create unique index if not exists lojas_cnpj on lojas (cnpj) where cnpj is not null;

-- ---------------------------------------------------------------------
-- Configuração de coleta (fica separada de "lojas" porque pode ter
-- cookies/headers: NUNCA exposta ao app).
-- ---------------------------------------------------------------------
create table if not exists coleta_config (
  id               uuid primary key default gen_random_uuid(),
  rede_id          uuid not null references redes(id),
  id_externo_loja  text not null,
  ativa            boolean not null default true,
  config           jsonb not null default '{}'::jsonb,
  unique (rede_id, id_externo_loja)
);

-- ---------------------------------------------------------------------
-- Produtos unificados entre redes.
--   gtin: EAN/GTIN válido, normalizado com zeros à esquerda (14 dígitos).
--   codigo_interno: para hortifrúti/granel sem EAN, padrão
--                   'CST-<NOME-NORMALIZADO>', ex.: 'CST-ABACAXI-PEROLA'.
-- ---------------------------------------------------------------------
create table if not exists produtos (
  id              uuid primary key default gen_random_uuid(),
  gtin            varchar(14) unique,
  codigo_interno  text unique,
  nome            text not null,
  marca           text,
  categoria       text,
  unidade         text not null default 'UN' check (unidade in ('UN','KG')),
  por_peso        boolean not null default false,  -- true: preço é por kg
  revisar         boolean not null default false,  -- criado sem GTIN: conferir/mesclar à mão
  criado_em       timestamptz not null default now(),
  constraint produto_tem_chave check (gtin is not null or codigo_interno is not null)
);
create index if not exists produtos_nome_trgm on produtos using gin (nome gin_trgm_ops);

-- Como cada rede chama o produto (ID fixo do site -> produto unificado)
create table if not exists produtos_rede (
  rede_id             uuid not null references redes(id),
  id_externo_produto  text not null,
  produto_id          uuid not null references produtos(id) on delete cascade,
  sku                 text,
  nome_na_rede        text,
  url                 text,
  visto_em            timestamptz not null default now(),
  primary key (rede_id, id_externo_produto)
);
create index if not exists produtos_rede_produto on produtos_rede (produto_id);

-- ---------------------------------------------------------------------
-- Preço atual por loja + produto + fonte.
-- fonte separa "preço do site" de "preço da nota" e "preço do lojista",
-- para um não sobrescrever o outro e criar falsas quedas no histórico.
-- ---------------------------------------------------------------------
create table if not exists precos (
  loja_id                 uuid not null references lojas(id) on delete cascade,
  produto_id              uuid not null references produtos(id) on delete cascade,
  fonte                   text not null default 'site' check (fonte in ('site','nfce','lojista')),
  preco_atual             numeric(10,2) not null check (preco_atual > 0),
  preco_anterior          numeric(10,2),
  preco_lista             numeric(10,2),          -- "de R$ X" riscado no site
  preco_atacado           numeric(10,2),          -- "a partir de N un." (atacarejo)
  qtd_min_atacado         integer,
  limite_maximo_unidades  integer,                -- ex.: máx. 12 por cliente
  disponivel              boolean not null default true,
  coletado_em             timestamptz not null default now(),   -- última vez visto
  alterado_em             timestamptz not null default now(),   -- última mudança de preço
  primary key (loja_id, produto_id, fonte)
);
create index if not exists precos_produto on precos (produto_id);

create table if not exists historico_precos (
  id             bigint generated always as identity primary key,
  loja_id        uuid not null,
  produto_id     uuid not null,
  fonte          text not null,
  preco_antigo   numeric(10,2),
  preco_novo     numeric(10,2) not null,
  variacao_pct   numeric(7,2) generated always as (
                   case when preco_antigo > 0
                        then round((preco_novo - preco_antigo) / preco_antigo * 100, 2) end
                 ) stored,
  registrado_em  timestamptz not null default now(),
  foreign key (loja_id, produto_id, fonte) references precos (loja_id, produto_id, fonte) on delete cascade
);
create index if not exists historico_busca on historico_precos (produto_id, loja_id, registrado_em desc);

-- Log de cada execução do robô
create table if not exists coletas (
  id               bigint generated always as identity primary key,
  rede_id          uuid references redes(id),
  id_externo_loja  text,
  iniciada_em      timestamptz not null default now(),
  terminada_em     timestamptz,
  paginas          integer not null default 0,
  itens            integer not null default 0,
  novos            integer not null default 0,
  alterados        integer not null default 0,
  iguais           integer not null default 0,
  erros            integer not null default 0,
  status           text not null default 'rodando',   -- rodando | ok | parcial | bloqueado | falhou
  mensagem         text
);

-- ---------------------------------------------------------------------
-- Triggers: qualquer fonte (robô, NFC-e, painel do lojista) que gravar
-- em "precos" ganha preco_anterior + histórico + aviso de queda.
-- ---------------------------------------------------------------------
create or replace function trg_precos_antes() returns trigger
language plpgsql as $$
begin
  if new.preco_atual is distinct from old.preco_atual then
    new.preco_anterior := old.preco_atual;
    new.alterado_em    := now();
  else
    new.preco_anterior := old.preco_anterior;
    new.alterado_em    := old.alterado_em;
  end if;
  return new;
end $$;

drop trigger if exists precos_antes on precos;
create trigger precos_antes before update on precos
  for each row execute function trg_precos_antes();

create or replace function trg_precos_historico() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into historico_precos (loja_id, produto_id, fonte, preco_antigo, preco_novo)
    values (new.loja_id, new.produto_id, new.fonte, null, new.preco_atual);
  elsif new.preco_atual is distinct from old.preco_atual then
    insert into historico_precos (loja_id, produto_id, fonte, preco_antigo, preco_novo)
    values (new.loja_id, new.produto_id, new.fonte, old.preco_atual, new.preco_atual);
    if new.preco_atual < old.preco_atual then
      -- Um serviço de push pode escutar este canal (LISTEN queda_preco)
      perform pg_notify('queda_preco', json_build_object(
        'loja_id', new.loja_id, 'produto_id', new.produto_id,
        'de', old.preco_atual, 'para', new.preco_atual)::text);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists precos_historico on precos;
create trigger precos_historico after insert or update of preco_atual on precos
  for each row execute function trg_precos_historico();

-- ---------------------------------------------------------------------
-- Função chamada pelo robô: recebe um lote de itens (jsonb) e faz o
-- casamento de produto + upsert de preço em todas as lojas do alvo.
-- Ordem de casamento: ID fixo da rede -> GTIN -> código interno -> cria.
-- ---------------------------------------------------------------------
create or replace function cestou_registrar_coleta(p_rede_id uuid, p_lojas uuid[], p_itens jsonb)
returns table (novos integer, alterados integer, iguais integer)
language plpgsql as $$
declare
  it      jsonb;
  v_prod  uuid;
  v_gtin  text;
  v_cod   text;
  v_preco numeric(10,2);
  v_old   numeric(10,2);
  v_loja  uuid;
  n_novos integer := 0;
  n_alt   integer := 0;
  n_ig    integer := 0;
begin
  for it in select value from jsonb_array_elements(p_itens) loop
    v_gtin  := nullif(it->>'gtin', '');
    v_cod   := nullif(it->>'codigo_interno', '');
    v_preco := round((it->>'preco')::numeric, 2);
    v_prod  := null;

    select pr.produto_id into v_prod from produtos_rede pr
     where pr.rede_id = p_rede_id and pr.id_externo_produto = it->>'id_externo_produto';

    if v_prod is null and v_gtin is not null then
      select p.id into v_prod from produtos p where p.gtin = v_gtin;
    end if;
    if v_prod is null and v_gtin is null and v_cod is not null then
      select p.id into v_prod from produtos p where p.codigo_interno = v_cod;
    end if;
    if v_prod is null then
      insert into produtos (gtin, codigo_interno, nome, marca, categoria, unidade, por_peso, revisar)
      values (v_gtin,
              case when v_gtin is null then v_cod end,
              it->>'nome',
              nullif(it->>'marca', ''),
              nullif(it->>'categoria', ''),
              coalesce(nullif(it->>'unidade', ''), 'UN'),
              coalesce((it->>'por_peso')::boolean, false),
              v_gtin is null)
      on conflict do nothing
      returning id into v_prod;
      if v_prod is null then
        select p.id into v_prod from produtos p
         where (v_gtin is not null and p.gtin = v_gtin) or (v_gtin is null and p.codigo_interno = v_cod)
         limit 1;
      end if;
    end if;

    insert into produtos_rede (rede_id, id_externo_produto, produto_id, sku, nome_na_rede, url)
    values (p_rede_id, it->>'id_externo_produto', v_prod, it->>'sku', it->>'nome', it->>'url')
    on conflict (rede_id, id_externo_produto) do update
      set sku = excluded.sku, nome_na_rede = excluded.nome_na_rede,
          url = excluded.url, visto_em = now();

    foreach v_loja in array p_lojas loop
      select pc.preco_atual into v_old from precos pc
       where pc.loja_id = v_loja and pc.produto_id = v_prod and pc.fonte = 'site';
      if not found then n_novos := n_novos + 1;
      elsif v_old <> v_preco then n_alt := n_alt + 1;
      else n_ig := n_ig + 1;
      end if;

      insert into precos (loja_id, produto_id, fonte, preco_atual, preco_lista, preco_atacado,
                          qtd_min_atacado, limite_maximo_unidades, disponivel, coletado_em)
      values (v_loja, v_prod, 'site', v_preco,
              (it->>'preco_lista')::numeric, (it->>'preco_atacado')::numeric,
              (it->>'qtd_min_atacado')::integer, (it->>'limite_maximo_unidades')::integer,
              coalesce((it->>'disponivel')::boolean, true), now())
      on conflict (loja_id, produto_id, fonte) do update
        set preco_atual = excluded.preco_atual,          -- triggers cuidam de anterior/histórico
            preco_lista = excluded.preco_lista,
            preco_atacado = excluded.preco_atacado,
            qtd_min_atacado = excluded.qtd_min_atacado,
            limite_maximo_unidades = excluded.limite_maximo_unidades,
            disponivel = excluded.disponivel,
            coletado_em = now();
    end loop;
  end loop;

  return query select n_novos, n_alt, n_ig;
end $$;

-- Só o robô (conexão direta / service role) chama esta função.
revoke execute on function cestou_registrar_coleta(uuid, uuid[], jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function cestou_registrar_coleta(uuid, uuid[], jsonb) from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Quedas de preço das últimas 24h (base para os alertas do sino)
-- ---------------------------------------------------------------------
create or replace view v_quedas_24h with (security_invoker = true) as
select h.registrado_em, h.preco_antigo, h.preco_novo, h.variacao_pct, h.fonte,
       p.id as produto_id, p.nome as produto, p.marca, p.gtin,
       l.id as loja_id, l.nome as loja, r.nome as rede
  from historico_precos h
  join produtos p on p.id = h.produto_id
  join lojas    l on l.id = h.loja_id
  join redes    r on r.id = l.rede_id
 where h.preco_antigo is not null
   and h.preco_novo < h.preco_antigo
   and h.registrado_em > now() - interval '24 hours';

-- ---------------------------------------------------------------------
-- RLS: o app (chave anon) só lê; ninguém lê coleta_config/coletas.
-- O robô usa a conexão direta do Postgres, que ignora RLS.
-- ---------------------------------------------------------------------
alter table redes            enable row level security;
alter table lojas            enable row level security;
alter table produtos         enable row level security;
alter table produtos_rede    enable row level security;
alter table precos           enable row level security;
alter table historico_precos enable row level security;
alter table coleta_config    enable row level security;
alter table coletas          enable row level security;

drop policy if exists leitura_publica on redes;
create policy leitura_publica on redes            for select using (true);
drop policy if exists leitura_publica on lojas;
create policy leitura_publica on lojas            for select using (ativa);
drop policy if exists leitura_publica on produtos;
create policy leitura_publica on produtos         for select using (true);
drop policy if exists leitura_publica on precos;
create policy leitura_publica on precos           for select using (true);
drop policy if exists leitura_publica on historico_precos;
create policy leitura_publica on historico_precos for select using (true);
