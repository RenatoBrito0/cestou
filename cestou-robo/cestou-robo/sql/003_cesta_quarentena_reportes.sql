-- =====================================================================
-- Cestou · 003: cesta essencial, preço normalizado, quarentena e reportes
-- Rode depois do 001. Pode rodar de novo sem quebrar (idempotente).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Conteúdo da embalagem (5 kg, 0,9 l, 30 un) para comparar preço por
--    kg/litro/unidade entre marcas e tamanhos diferentes.
-- ---------------------------------------------------------------------
alter table produtos add column if not exists conteudo_qtd numeric(10,4);
alter table produtos add column if not exists conteudo_un  text;
do $$ begin
  alter table produtos add constraint produtos_conteudo_un_check check (conteudo_un in ('kg','l','un'));
exception when duplicate_object then null; end $$;

-- Fonte 'usuario' = etiqueta de gôndola (OCR) / reporte confirmado por 2 pessoas
-- Fonte 'manual'  = equipe Cestou anotando na loja (Supercei, Primor, São Jorge...)
alter table precos drop constraint if exists precos_fonte_check;
alter table precos add constraint precos_fonte_check
  check (fonte in ('site','nfce','lojista','usuario','manual'));

alter table precos add column if not exists promo_ate timestamptz;            -- fim da promoção do site
alter table precos add column if not exists so_site   boolean not null default false; -- exclusivo e-commerce

alter table coletas add column if not exists suspeitos integer not null default 0;

-- Adaptadores do robô: vtex (busca legada), faststore (Atacadão), json (mapa de campos, ex.: Ibecom), manual
alter table redes drop constraint if exists redes_plataforma_check;
alter table redes add constraint redes_plataforma_check check (plataforma in ('vtex','faststore','json','manual'));

-- Mesma regra do normalizarGtin() do robô: 14 dígitos, dígito verificador,
-- descarta "SEM GTIN" e código de balança (EAN-13 começando com 2).
create or replace function cestou_gtin14(bruto text) returns varchar(14)
language plpgsql immutable as $$
declare
  d    text := regexp_replace(coalesce(bruto, ''), '\D', '', 'g');
  n    int  := length(d);
  soma int  := 0;
begin
  if d !~ '^(\d{8}|\d{12,14})$' or d ~ '^0+$' then return null; end if;
  if n = 13 and left(d, 1) = '2' then return null; end if;
  for i in 1 .. n - 1 loop
    soma := soma + substr(d, i, 1)::int * case when (n - i) % 2 = 1 then 3 else 1 end;
  end loop;
  if (10 - soma % 10) % 10 <> right(d, 1)::int then return null; end if;
  return lpad(d, 14, '0');
end $$;

create or replace function cestou_sem_acento(t text) returns text
language sql immutable as $$
  select lower(translate(t,
    'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
    'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc'))
$$;

-- ---------------------------------------------------------------------
-- 2. Quarentena: variação brusca (padrão > 50%) quase sempre é erro de
--    coleta (preço por 100 g lido como por kg, kit lido como unidade...).
--    O preço novo só entra se aparecer igual na coleta seguinte.
-- ---------------------------------------------------------------------
create table if not exists precos_suspeitos (
  loja_id       uuid not null references lojas(id) on delete cascade,
  produto_id    uuid not null references produtos(id) on delete cascade,
  preco_atual   numeric(10,2) not null,   -- o que está valendo no app
  preco         numeric(10,2) not null,   -- o que o site mostrou
  nome_na_rede  text,
  visto_em      timestamptz not null default now(),
  primary key (loja_id, produto_id)
);

drop function if exists cestou_registrar_coleta(uuid, uuid[], jsonb);
create or replace function cestou_registrar_coleta(
  p_rede_id uuid, p_lojas uuid[], p_itens jsonb, p_limite_variacao numeric default 0.5)
returns table (novos integer, alterados integer, iguais integer, suspeitos integer)
language plpgsql as $$
#variable_conflict use_column
declare
  it        jsonb;
  v_prod    uuid;
  v_gtin    text;
  v_cod     text;
  v_preco   numeric(10,2);
  v_old     numeric(10,2);
  v_susp    numeric(10,2);
  v_loja    uuid;
  v_aplicar boolean;
  n_novos   integer := 0;
  n_alt     integer := 0;
  n_ig      integer := 0;
  n_susp    integer := 0;
begin
  for it in select value from jsonb_array_elements(p_itens) loop
    v_gtin  := nullif(it->>'gtin', '');
    v_cod   := nullif(it->>'codigo_interno', '');
    v_preco := round((it->>'preco')::numeric, 2);
    v_prod  := null;

    -- Casamento: ID fixo da rede -> GTIN -> código interno -> cria
    select pr.produto_id into v_prod from produtos_rede pr
     where pr.rede_id = p_rede_id and pr.id_externo_produto = it->>'id_externo_produto';
    if v_prod is null and v_gtin is not null then
      select p.id into v_prod from produtos p where p.gtin = v_gtin;
    end if;
    if v_prod is null and v_gtin is null and v_cod is not null then
      select p.id into v_prod from produtos p where p.codigo_interno = v_cod;
    end if;
    if v_prod is null then
      insert into produtos (gtin, codigo_interno, nome, marca, categoria, unidade, por_peso, revisar,
                            conteudo_qtd, conteudo_un)
      values (v_gtin,
              case when v_gtin is null then v_cod end,
              it->>'nome',
              nullif(it->>'marca', ''),
              nullif(it->>'categoria', ''),
              coalesce(nullif(it->>'unidade', ''), 'UN'),
              coalesce((it->>'por_peso')::boolean, false),
              v_gtin is null,
              (it->>'conteudo_qtd')::numeric,
              nullif(it->>'conteudo_un', ''))
      on conflict do nothing
      returning id into v_prod;
      if v_prod is null then
        select p.id into v_prod from produtos p
         where (v_gtin is not null and p.gtin = v_gtin) or (v_gtin is null and p.codigo_interno = v_cod)
         limit 1;
      end if;
    elsif it->>'conteudo_qtd' is not null then
      update produtos set conteudo_qtd = (it->>'conteudo_qtd')::numeric, conteudo_un = it->>'conteudo_un'
       where id = v_prod and conteudo_qtd is null;
    end if;

    insert into produtos_rede (rede_id, id_externo_produto, produto_id, sku, nome_na_rede, url)
    values (p_rede_id, it->>'id_externo_produto', v_prod, it->>'sku', it->>'nome', it->>'url')
    on conflict (rede_id, id_externo_produto) do update
      set sku = excluded.sku, nome_na_rede = excluded.nome_na_rede,
          url = excluded.url, visto_em = now();

    foreach v_loja in array p_lojas loop
      v_aplicar := true;
      select pc.preco_atual into v_old from precos pc
       where pc.loja_id = v_loja and pc.produto_id = v_prod and pc.fonte = 'site';

      if not found then
        n_novos := n_novos + 1;
      elsif v_old = v_preco then
        n_ig := n_ig + 1;
      elsif abs(v_preco - v_old) / v_old > p_limite_variacao then
        select s.preco into v_susp from precos_suspeitos s
         where s.loja_id = v_loja and s.produto_id = v_prod;
        -- 2ª coleta seguida no mesmo patamar (±10% do suspeito): é preço novo de verdade
        if found and abs(v_preco - v_susp) <= v_susp * 0.1 then
          n_alt := n_alt + 1;
        else
          v_aplicar := false;
          n_susp := n_susp + 1;
          insert into precos_suspeitos (loja_id, produto_id, preco_atual, preco, nome_na_rede)
          values (v_loja, v_prod, v_old, v_preco, it->>'nome')
          on conflict (loja_id, produto_id) do update
            set preco = excluded.preco, preco_atual = excluded.preco_atual,
                nome_na_rede = excluded.nome_na_rede, visto_em = now();
        end if;
      else
        n_alt := n_alt + 1;
      end if;

      if v_aplicar then
        delete from precos_suspeitos s where s.loja_id = v_loja and s.produto_id = v_prod;
        insert into precos (loja_id, produto_id, fonte, preco_atual, preco_lista, preco_atacado,
                            qtd_min_atacado, limite_maximo_unidades, disponivel, coletado_em,
                            promo_ate, so_site)
        values (v_loja, v_prod, 'site', v_preco,
                (it->>'preco_lista')::numeric, (it->>'preco_atacado')::numeric,
                (it->>'qtd_min_atacado')::integer, (it->>'limite_maximo_unidades')::integer,
                coalesce((it->>'disponivel')::boolean, true), now(),
                (it->>'promo_ate')::timestamptz, coalesce((it->>'so_site')::boolean, false))
        on conflict (loja_id, produto_id, fonte) do update
          set preco_atual = excluded.preco_atual,        -- triggers cuidam de anterior/histórico
              preco_lista = excluded.preco_lista,
              preco_atacado = excluded.preco_atacado,
              qtd_min_atacado = excluded.qtd_min_atacado,
              limite_maximo_unidades = excluded.limite_maximo_unidades,
              disponivel = excluded.disponivel,
              promo_ate = excluded.promo_ate,
              so_site = excluded.so_site,
              coletado_em = now();
      end if;
    end loop;
  end loop;

  return query select n_novos, n_alt, n_ig, n_susp;
end $$;

revoke execute on function cestou_registrar_coleta(uuid, uuid[], jsonb, numeric) from public;

-- ---------------------------------------------------------------------
-- 3. Cesta essencial: o item "genérico" que o usuário põe na lista
--    ("Arroz tipo 1 5 kg") e quais produtos reais valem como ele.
-- ---------------------------------------------------------------------
create table if not exists cesta_itens (
  codigo       text primary key,                  -- 'ARROZ-T1-5KG'
  nome         text not null,                     -- 'Arroz branco tipo 1 5 kg'
  categoria    text not null,
  termo_busca  text not null,                     -- o que o robô pesquisa no site
  ref_qtd      numeric(10,4) not null,            -- 5
  ref_un       text not null check (ref_un in ('kg','l','un')),
  por_peso     boolean not null default false,    -- hortifrúti/açougue: preço por kg
  prioridade   smallint not null default 2,       -- 1 = cesta básica DIEESE, 2 = essencial, 3 = complementar
  ativo        boolean not null default true
);

create table if not exists cesta_equivalencias (
  cesta_codigo  text not null references cesta_itens(codigo) on delete cascade on update cascade,
  produto_id    uuid not null references produtos(id) on delete cascade,
  status        text not null default 'pendente' check (status in ('pendente','aprovado','rejeitado')),
  score         real,
  criado_em     timestamptz not null default now(),
  primary key (cesta_codigo, produto_id)
);
create index if not exists cesta_equiv_produto on cesta_equivalencias (produto_id) where status = 'aprovado';

-- Sugere produtos para cada item da cesta (nome parecido + embalagem compatível).
-- Vocês aprovam no Table Editor do Supabase: filtro status = pendente.
drop function if exists cestou_sugerir_equivalencias(real, int);
create or replace function cestou_sugerir_equivalencias(p_min real default 0.3, p_por_item int default 6)
returns integer language plpgsql as $$
declare n integer;
begin
  insert into cesta_equivalencias (cesta_codigo, produto_id, score)
  select ci.codigo, s.id, s.score
    from cesta_itens ci
   cross join lateral (
     select p.id, word_similarity(cestou_sem_acento(ci.termo_busca), cestou_sem_acento(p.nome)) as score
       from produtos p
      where p.por_peso = ci.por_peso
        -- o nome começa pelo "o quê" do item (arroz não vira sugestão para feijão)
        and cestou_sem_acento(p.nome) like split_part(cestou_sem_acento(ci.termo_busca), ' ', 1) || '%'
        -- palavras que diferenciam (preto x carioca, integral x desnatado): 5+ letras, fora a 1ª
        and not exists (
              select 1 from unnest((string_to_array(cestou_sem_acento(ci.termo_busca), ' '))[2:]) w
               where w ~ '^[a-z]{5,}$' and position(w in cestou_sem_acento(p.nome)) = 0)
        -- mesma classe de embalagem (250 g não vale como 500 g; 900 ml vale como 1 L)
        and (p.conteudo_un is null
             or (p.conteudo_un = ci.ref_un and p.conteudo_qtd between ci.ref_qtd * 0.75 and ci.ref_qtd * 1.5))
      order by score desc
      limit p_por_item
   ) s
   where ci.ativo and s.score >= p_min
  on conflict (cesta_codigo, produto_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Preço de cada item da cesta em cada loja: o produto aprovado mais barato,
-- convertido para a quantidade de referência (R$/5 kg, R$/900 ml, R$/30 un).
-- Entre fontes: prova de caixa/gôndola (nota, usuário, lojista) dos últimos
-- 3 dias vence o site (preço online costuma diferir da loja); depois, o mais recente.
create or replace view v_cesta_loja with (security_invoker = true) as
with recente as (
  select distinct on (pc.loja_id, pc.produto_id) pc.*
    from precos pc
   where pc.disponivel
   order by pc.loja_id, pc.produto_id,
            (pc.fonte <> 'site' and pc.coletado_em > now() - interval '3 days') desc,
            pc.coletado_em desc
), candidatos as (
  select ci.codigo as cesta_codigo, ci.nome as item, r.loja_id, r.produto_id, pr.nome as produto,
         r.fonte, r.preco_atual, r.coletado_em,
         (pr.conteudo_qtd > 0 and pr.conteudo_un = ci.ref_un) as normalizado,
         case when pr.conteudo_qtd > 0 and pr.conteudo_un = ci.ref_un
              then round(r.preco_atual / pr.conteudo_qtd * ci.ref_qtd, 2)
              else r.preco_atual end as preco_ref
    from cesta_equivalencias e
    join cesta_itens ci on ci.codigo = e.cesta_codigo and ci.ativo
    join produtos pr    on pr.id = e.produto_id
    join recente r      on r.produto_id = e.produto_id
   where e.status = 'aprovado'
)
select distinct on (cesta_codigo, loja_id) *
  from candidatos
 order by cesta_codigo, loja_id, preco_ref, coletado_em desc;

-- O coração do app: total da lista do usuário em cada loja.
--   select * from cestou_comparar_lista('[{"codigo":"ARROZ-T1-5KG","qtd":1},{"codigo":"TOMATE-KG","qtd":2}]');
-- Lojas com a lista completa vêm primeiro; total de loja com item faltando não é comparável.
create or replace function cestou_comparar_lista(
  p_itens jsonb, p_lojas uuid[] default null, p_max_dias int default 15)
returns table (loja_id uuid, loja text, rede text, total numeric, encontrados int, faltando int,
               preco_mais_antigo timestamptz)
language sql stable security invoker as $$
  with lista as (
    select x->>'codigo' as codigo, coalesce((x->>'qtd')::numeric, 1) as qtd
      from jsonb_array_elements(p_itens) x
  ), alvo as (
    select l.id, l.nome, r.nome as rede
      from lojas l join redes r on r.id = l.rede_id
     where l.ativa and (p_lojas is null or l.id = any (p_lojas))
  )
  select a.id, a.nome, a.rede,
         round(sum(v.preco_ref * li.qtd), 2),
         count(v.cesta_codigo)::int,
         (count(*) - count(v.cesta_codigo))::int,
         min(v.coletado_em)
    from alvo a
   cross join lista li
    left join v_cesta_loja v
           on v.loja_id = a.id and v.cesta_codigo = li.codigo
          and v.coletado_em > now() - make_interval(days => p_max_dias)
   group by a.id, a.nome, a.rede
   order by 6 asc, 4 asc nulls last
$$;

-- ---------------------------------------------------------------------
-- 4. Reportes dos usuários: NFC-e (QR Code), etiqueta (OCR) e divergência.
--    NFC-e é documento fiscal: entra direto. Etiqueta/divergência precisam
--    de 2 usuários diferentes com o mesmo preço em 48 h.
-- ---------------------------------------------------------------------
create table if not exists reportes_preco (
  id           bigint generated always as identity primary key,
  origem       text not null check (origem in ('nfce','etiqueta_ocr','divergencia')),
  loja_id      uuid references lojas(id) on delete cascade,
  cnpj         varchar(14),                     -- da nota, quando a loja ainda não está cadastrada
  produto_id   uuid references produtos(id) on delete cascade,
  gtin         varchar(14),
  descricao    text,                            -- como veio na nota/etiqueta (para casar à mão)
  preco_visto  numeric(10,2) not null check (preco_visto > 0),
  chave_nfce   varchar(44),
  n_item       integer,
  foto_url     text,
  usuario_id   uuid,
  visto_em     timestamptz not null default now(),   -- emissão da nota / hora da foto
  status       text not null default 'pendente' check (status in ('pendente','aceito','rejeitado','expirado')),
  criado_em    timestamptz not null default now()
);
create unique index if not exists reportes_nfce_item on reportes_preco (chave_nfce, n_item) where chave_nfce is not null;
create index if not exists reportes_pendentes on reportes_preco (loja_id, produto_id, preco_visto) where status = 'pendente';

-- Usuário logado (Supabase/PostgREST) sem depender do schema auth.
create or replace function cestou_usuario_atual() returns uuid
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub',
                  nullif(current_setting('request.jwt.claim.sub', true), ''))::uuid
$$;

-- Recebe o JSON do "Leitor NFC-e DF" e registra os itens.
-- Preço = (valor_total - desconto) / quantidade: o que a pessoa pagou de fato.
create or replace function cestou_registrar_nfce(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_loja   uuid;
  v_cnpj   text := regexp_replace(coalesce(p->>'cnpj_filial', ''), '\D', '', 'g');
  v_chave  text := regexp_replace(coalesce(p->>'chave', ''), '\D', '', 'g');
  v_user   uuid := cestou_usuario_atual();
  v_em     timestamptz;
  it       jsonb;
  v_gtin   text;
  v_prod   uuid;
  v_preco  numeric;
  n_itens  int := 0;
  n_casados int := 0;
begin
  if length(v_chave) <> 44 then raise exception 'chave da NFC-e inválida'; end if;
  begin
    -- data da nota é hora de Brasília, sem fuso: lê como "relógio de parede" e converte
    v_em := (to_timestamp(substring(p->>'emissao' from '\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2}'),
                          'DD/MM/YYYY HH24:MI:SS') at time zone current_setting('TimeZone'))
            at time zone 'America/Sao_Paulo';
  exception when others then v_em := null;
  end;
  v_em := coalesce(v_em, now());
  if v_em < now() - interval '30 days' then raise exception 'nota com mais de 30 dias'; end if;

  select l.id into v_loja from lojas l where l.cnpj = v_cnpj;

  for it in select value from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    v_preco := case when (it->>'quantidade')::numeric > 0 and (it->>'valor_total')::numeric > 0
                    then round(((it->>'valor_total')::numeric - coalesce((it->>'desconto')::numeric, 0))
                               / (it->>'quantidade')::numeric, 2)
                    else (it->>'preco_unitario')::numeric end;
    continue when v_preco is null or v_preco <= 0;
    v_gtin := cestou_gtin14(it->>'ean');
    v_prod := null;
    if v_gtin is not null then select id into v_prod from produtos where gtin = v_gtin; end if;

    insert into reportes_preco (origem, loja_id, cnpj, produto_id, gtin, descricao, preco_visto,
                                chave_nfce, n_item, usuario_id, visto_em)
    values ('nfce', v_loja, v_cnpj, v_prod, v_gtin, it->>'descricao', v_preco,
            v_chave, coalesce((it->>'n')::int, n_itens + 1), v_user, v_em)
    on conflict do nothing;
    if found then
      n_itens := n_itens + 1;
      if v_prod is not null then n_casados := n_casados + 1; end if;
    end if;
  end loop;

  return jsonb_build_object('loja_encontrada', v_loja is not null, 'itens', n_itens, 'casados', n_casados);
end $$;

-- Aceita os reportes confirmados e grava em "precos" (triggers geram histórico).
create or replace function cestou_processar_reportes() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select rp.loja_id, rp.produto_id, rp.preco_visto,
           bool_or(rp.origem = 'nfce') as tem_nota, max(rp.visto_em) as visto_em
      from reportes_preco rp
     where rp.status = 'pendente' and rp.loja_id is not null and rp.produto_id is not null
       and (rp.origem = 'nfce' or rp.criado_em > now() - interval '48 hours')
     group by rp.loja_id, rp.produto_id, rp.preco_visto
    having bool_or(rp.origem = 'nfce') or count(distinct rp.usuario_id) >= 2
  loop
    insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em)
    values (r.loja_id, r.produto_id, case when r.tem_nota then 'nfce' else 'usuario' end,
            r.preco_visto, r.visto_em)
    on conflict (loja_id, produto_id, fonte) do update
      set preco_atual = excluded.preco_atual, coletado_em = excluded.coletado_em, disponivel = true
      where precos.coletado_em <= excluded.coletado_em;     -- nota velha não sobrescreve nota nova
    update reportes_preco set status = 'aceito'
     where status = 'pendente' and loja_id = r.loja_id and produto_id = r.produto_id
       and preco_visto = r.preco_visto;
    n := n + 1;
  end loop;
  update reportes_preco set status = 'expirado'
   where status = 'pendente' and origem <> 'nfce' and criado_em < now() - interval '7 days';
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 5. RLS e permissões
-- ---------------------------------------------------------------------
alter table cesta_itens         enable row level security;
alter table cesta_equivalencias enable row level security;
alter table precos_suspeitos    enable row level security;
alter table reportes_preco      enable row level security;

drop policy if exists leitura_publica on cesta_itens;
create policy leitura_publica on cesta_itens for select using (ativo);
drop policy if exists leitura_publica on cesta_equivalencias;
create policy leitura_publica on cesta_equivalencias for select using (status = 'aprovado');

drop policy if exists usuario_envia on reportes_preco;
create policy usuario_envia on reportes_preco for insert
  with check (origem <> 'nfce' and usuario_id = cestou_usuario_atual() and status = 'pendente');
drop policy if exists usuario_le_os_seus on reportes_preco;
create policy usuario_le_os_seus on reportes_preco for select using (usuario_id = cestou_usuario_atual());

revoke execute on function cestou_processar_reportes() from public;
revoke execute on function cestou_sugerir_equivalencias(real, int) from public;
revoke execute on function cestou_registrar_nfce(jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function cestou_processar_reportes() from anon, authenticated';
    execute 'revoke execute on function cestou_sugerir_equivalencias(real, int) from anon, authenticated';
    execute 'revoke execute on function cestou_registrar_nfce(jsonb) from anon';
    execute 'grant execute on function cestou_registrar_nfce(jsonb) to authenticated';
    execute 'grant execute on function cestou_comparar_lista(jsonb, uuid[], int) to anon, authenticated';
    execute 'grant insert, select on reportes_preco to authenticated';
  end if;
end $$;
