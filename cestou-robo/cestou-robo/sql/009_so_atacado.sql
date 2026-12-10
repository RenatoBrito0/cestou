-- =====================================================================
-- Cestou · 009: preço só de atacado (a partir de N unidades) fora do ranking unitário
--
-- Algumas filiais só vendem certos itens a partir de N unidades (ex.: Atacadão
-- Valparaíso, Arroz Butuí 5kg R$ 21,99 "a partir de 6", sem preço unitário).
-- Regra 4 do ranking: ordena pelo preço unitário; o de atacado só aparece no card.
-- Então esse preço é guardado com so_atacado = true e fica FORA de v_preco_vigente
-- (busca, ranking e cesta). Continua no banco (histórico/modo fardo no futuro).
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008, 009. Pode rodar de novo.
-- =====================================================================

alter table precos add column if not exists so_atacado boolean not null default false;

-- Mesmo corpo do 003, gravando também so_atacado (vem do robô em cada item)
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
                            promo_ate, so_site, so_atacado)
        values (v_loja, v_prod, 'site', v_preco,
                (it->>'preco_lista')::numeric, (it->>'preco_atacado')::numeric,
                (it->>'qtd_min_atacado')::integer, (it->>'limite_maximo_unidades')::integer,
                coalesce((it->>'disponivel')::boolean, true), now(),
                (it->>'promo_ate')::timestamptz, coalesce((it->>'so_site')::boolean, false),
                coalesce((it->>'so_atacado')::boolean, false))
        on conflict (loja_id, produto_id, fonte) do update
          set preco_atual = excluded.preco_atual,        -- triggers cuidam de anterior/histórico
              preco_lista = excluded.preco_lista,
              preco_atacado = excluded.preco_atacado,
              qtd_min_atacado = excluded.qtd_min_atacado,
              limite_maximo_unidades = excluded.limite_maximo_unidades,
              disponivel = excluded.disponivel,
              promo_ate = excluded.promo_ate,
              so_site = excluded.so_site,
              so_atacado = excluded.so_atacado,
              coletado_em = now();
      end if;
    end loop;
  end loop;

  return query select n_novos, n_alt, n_ig, n_susp;
end $$;

revoke execute on function cestou_registrar_coleta(uuid, uuid[], jsonb, numeric) from public;

-- Mesma regra do 005 + "not so_atacado". A coluna nova fica no fim de pc.*, então o replace é aceito.
create or replace view v_preco_vigente with (security_invoker = true) as
select distinct on (pc.loja_id, pc.produto_id) pc.*
  from precos pc
 where pc.disponivel
   and not pc.so_atacado
   and (pc.promo_ate is null or pc.promo_ate >= now())
 order by pc.loja_id, pc.produto_id,
          (pc.fonte <> 'site' and pc.coletado_em > now() - interval '3 days') desc,
          pc.coletado_em desc;

grant select on v_preco_vigente to anon, authenticated;
