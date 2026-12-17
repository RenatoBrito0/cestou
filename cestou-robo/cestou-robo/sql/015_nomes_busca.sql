-- =====================================================================
-- Cestou · 015: a busca acha o produto por qualquer nome que ele tem nas redes
--
-- Problema: quando a nota chega antes do robô, o produto fica "CAFE MELIT TRAD 500G". Depois o Atacadão traz
-- "Café Melitta Tradicional 500g", mas esse nome ficava só em produtos_rede.nome_na_rede e a busca por
-- "café melitta" não achava nada.
--
-- produtos.nomes_extra: os outros nomes do produto nas redes (até 600 caracteres), e nome_busca passa a
-- incluí-los. cestou_atualizar_nomes(produto):
--   (a) nome que veio de nota (produtos_rede 'nfce:%' com esse nome) é trocado pelo nome de uma rede de site;
--   (b) nomes_extra = os outros nomes distintos.
-- Gatilhos em produtos_rede: depois de inserir, e depois de atualizar SÓ se nome_na_rede ou produto_id mudou
-- de fato (a coleta regrava o mesmo nome em todo item, toda vez).
--
-- Ordem: depois do 014. Pode rodar de novo.
-- =====================================================================

alter table produtos add column if not exists nomes_extra text;

-- nome_busca (coluna gerada do 005) passa a incluir nomes_extra. Coluna gerada não muda de expressão:
-- refaz a coluna e o índice trigram, uma vez só.
do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'produtos' and column_name = 'nome_busca'
                    and generation_expression like '%nomes_extra%') then
    drop index if exists produtos_nome_busca_trgm;
    alter table produtos drop column if exists nome_busca;
    alter table produtos add column nome_busca text
      generated always as (cestou_sem_acento(nome || coalesce(' ' || nomes_extra, ''))) stored;
  end if;
end $$;
create index if not exists produtos_nome_busca_trgm on produtos using gin (nome_busca gin_trgm_ops);

create or replace function cestou_atualizar_nomes(p_produto uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_nome  text;
  v_site  text;
  v_extra text;
begin
  select nome into v_nome from produtos where id = p_produto;
  if not found then return; end if;

  -- (a) nome da nota -> nome do site (o mais recente de uma rede com coleta pelo site)
  if exists (select 1 from produtos_rede
              where produto_id = p_produto and id_externo_produto like 'nfce:%' and nome_na_rede = v_nome) then
    select pr.nome_na_rede into v_site
      from produtos_rede pr join redes r on r.id = pr.rede_id
     where pr.produto_id = p_produto and r.plataforma <> 'manual'
       and pr.id_externo_produto not like 'nfce:%' and nullif(trim(pr.nome_na_rede), '') is not null
     order by pr.visto_em desc
     limit 1;
    v_nome := coalesce(v_site, v_nome);
  end if;

  -- (b) os outros nomes, sem repetir o nome principal (comparação sem acento e sem caixa)
  select nullif(left(string_agg(n, ' ' order by n), 600), '') into v_extra
    from (select distinct trim(nome_na_rede) as n from produtos_rede
           where produto_id = p_produto and nullif(trim(nome_na_rede), '') is not null
             and cestou_sem_acento(trim(nome_na_rede)) <> cestou_sem_acento(v_nome)) x;

  update produtos set nome = v_nome, nomes_extra = v_extra
   where id = p_produto and (nome, nomes_extra) is distinct from (v_nome, v_extra);
end $$;
revoke execute on function cestou_atualizar_nomes(uuid) from public;

create or replace function cestou_produtos_rede_nomes() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform cestou_atualizar_nomes(new.produto_id);
  if tg_op = 'UPDATE' and old.produto_id is distinct from new.produto_id then
    perform cestou_atualizar_nomes(old.produto_id);   -- o produto antigo perdeu um nome
  end if;
  return null;
end $$;
revoke execute on function cestou_produtos_rede_nomes() from public;

drop trigger if exists produtos_rede_nomes_ins on produtos_rede;
create trigger produtos_rede_nomes_ins after insert on produtos_rede
  for each row execute function cestou_produtos_rede_nomes();
-- "update of" sozinho dispara sempre que a coluna está no SET (a coleta põe nome_na_rede em todo upsert);
-- o WHEN é que segura o gatilho quando o valor é o mesmo.
drop trigger if exists produtos_rede_nomes_upd on produtos_rede;
create trigger produtos_rede_nomes_upd after update of nome_na_rede, produto_id on produtos_rede
  for each row
  when (old.nome_na_rede is distinct from new.nome_na_rede or old.produto_id is distinct from new.produto_id)
  execute function cestou_produtos_rede_nomes();

-- Uma vez nos produtos que já têm mais de um nome
select cestou_atualizar_nomes(produto_id)
  from produtos_rede
 where nullif(trim(nome_na_rede), '') is not null
 group by produto_id
having count(distinct trim(nome_na_rede)) > 1;
