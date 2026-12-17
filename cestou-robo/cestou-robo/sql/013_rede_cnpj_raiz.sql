-- =====================================================================
-- Cestou · 013: rede pela raiz do CNPJ e por apelido (nota do Assaí caía numa rede nova "Sendas Distribuidora S/A")
--
-- rede_cnpj_raiz: os 8 primeiros dígitos do CNPJ = a empresa. Toda filial do Assaí é 06057223xxxxxx.
-- redes.apelidos: outros nomes da rede na nota (razão social, nome antigo, sem acento...).
-- cestou_registrar_nfce procura a rede pela raiz e depois pelo nome/apelido; achando pelo nome numa nota
-- verificada, grava a raiz para a próxima nota da mesma empresa cair direto.
-- Também junta ao Assaí a rede "sendas-distribuidora-s-a", se uma nota antiga a tiver criado.
--
-- Ordem: depois do 012. Pode rodar de novo. Se rodar o 012 de novo, rode este depois (o 012 traz a versão antiga da função).
-- =====================================================================

create table if not exists rede_cnpj_raiz (
  raiz      char(8) primary key check (raiz ~ '^[0-9]{8}$'),
  rede_id   uuid not null references redes(id) on delete cascade,
  origem    text not null default 'manual' check (origem in ('manual', 'nfce')),
  criado_em timestamptz not null default now()
);
create index if not exists rede_cnpj_raiz_rede on rede_cnpj_raiz (rede_id);
-- Só o banco (funções security definer) e o robô leem: RLS ligado e nenhuma política = nada para anon/authenticated
alter table rede_cnpj_raiz enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on rede_cnpj_raiz from anon, authenticated';
  end if;
end $$;

alter table redes add column if not exists apelidos text[] not null default '{}';

insert into redes (slug, nome, plataforma, apelidos) values
  ('assai',     'Assaí Atacadista',        'manual', array['Assaí', 'Sendas Distribuidora']),
  ('dia-a-dia', 'Dia a Dia Atacadista',    'manual', array['Atacadão Dia a Dia', 'Dia a Dia']),
  ('ultrabox',  'Ultrabox Atacado',        'manual', array['Ultrabox']),
  ('tatico',    'Tático Barato Todo Dia',  'manual', array['Tático', 'Tatico'])
on conflict (slug) do update   -- só acrescenta o apelido que falta (rodar de novo não muda nada)
  set apelidos = redes.apelidos || array(select x from unnest(excluded.apelidos) x where x <> all (redes.apelidos));

-- Raiz conhecida (cadastro manual vale mais que a descoberta pela nota)
insert into rede_cnpj_raiz (raiz, rede_id, origem)
select '06057223', id, 'manual' from redes where slug = 'assai'
on conflict (raiz) do update set rede_id = excluded.rede_id, origem = 'manual';

-- Rede criada por nota do Assaí antes deste SQL: tudo dela passa para o Assaí e ela some
do $$
declare
  v_velha uuid := (select id from redes where slug = 'sendas-distribuidora-s-a');
  v_assai uuid := (select id from redes where slug = 'assai');
begin
  if v_velha is null then return; end if;
  update lojas set rede_id = v_assai where rede_id = v_velha;
  insert into produtos_rede (rede_id, id_externo_produto, produto_id, sku, nome_na_rede, url, visto_em)
  select v_assai, id_externo_produto, produto_id, sku, nome_na_rede, url, visto_em from produtos_rede where rede_id = v_velha
  on conflict (rede_id, id_externo_produto) do nothing;
  delete from produtos_rede where rede_id = v_velha;
  update coleta_config set rede_id = v_assai where rede_id = v_velha;
  update coletas set rede_id = v_assai where rede_id = v_velha;
  delete from rede_cnpj_raiz where rede_id = v_velha;
  delete from redes where id = v_velha;
end $$;

-- Rede pelo nome na nota: o nome ou apelido mais longo que aparece inteiro no texto vence
-- ("ATACADAO DIA A DIA" = Dia a Dia Atacadista, não Atacadão).
create or replace function cestou_rede_por_nome(p_texto text) returns uuid
language sql stable set search_path = public, extensions as $$
  select r.id
    from redes r
    cross join lateral unnest(array[r.nome] || r.apelidos) as a(nome)
    cross join lateral (select trim(regexp_replace(cestou_sem_acento(a.nome), '[^a-z0-9]+', ' ', 'g')) as n) x
   where length(x.n) >= 3
     and ' ' || regexp_replace(cestou_sem_acento(coalesce(p_texto, '')), '[^a-z0-9]+', ' ', 'g') || ' ' like '% ' || x.n || ' %'
   order by length(x.n) desc, r.criado_em
   limit 1
$$;

-- ---------------------------------------------------------------------
-- cestou_registrar_nfce: igual à do 012, só muda como acha a rede (raiz do CNPJ, depois nome/apelido)
-- ---------------------------------------------------------------------
create or replace function cestou_registrar_nfce(p_nota jsonb, p_verificada boolean, p_dispositivo uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_chave   text := regexp_replace(coalesce(p_nota->>'chave', ''), '\D', '', 'g');
  v_uf      text := case left(regexp_replace(coalesce(p_nota->>'chave', ''), '\D', '', 'g'), 2) when '53' then 'DF' when '52' then 'GO' end;
  v_cnpj    text;
  v_em      timestamptz;
  e         jsonb := coalesce(p_nota->'emitente', '{}'::jsonb);
  v_reg     nfce_recebidas;
  v_loja    uuid;
  v_rede    uuid;
  v_nova    boolean := false;
  v_cands   uuid[];
  it        jsonb;
  v_prod    uuid;
  v_gtin    text;
  v_preco   numeric;
  v_cod     text;
  v_desc    text;
  v_peso    boolean;
  v_cqtd    numeric;
  v_cun     text;
  n_itens   int := 0;
  n_casados int := 0;
  n_novos   int := 0;
  n_precos  int := 0;
begin
  if length(v_chave) <> 44 or v_uf is null or substring(v_chave, 21, 2) <> '65' then
    raise exception 'Chave de NFC-e inválida.';
  end if;
  v_cnpj := substring(v_chave, 7, 14);
  begin
    v_em := (p_nota->>'emitida_em')::timestamptz;
  exception when others then v_em := null;
  end;
  if v_em is null then raise exception 'A nota não informou a data de emissão.'; end if;
  if v_em > now() + interval '1 day' then raise exception 'Data de emissão inválida.'; end if;
  if v_em < now() - interval '30 days' then raise exception 'Nota com mais de 30 dias: o preço já ficou velho para comparar.'; end if;

  -- Mesma nota de novo: devolve o resumo da primeira leitura (texto colado pode virar leitura verificada depois)
  select * into v_reg from nfce_recebidas where chave = v_chave;
  if found and v_reg.status = 'lida' and (v_reg.verificada or not p_verificada) then
    return jsonb_build_object('ja_importada', true, 'chave', v_chave, 'verificada', v_reg.verificada,
      'loja_id', v_reg.loja_id, 'loja', (select nome from lojas where id = v_reg.loja_id),
      'itens_importados', v_reg.itens_importados);
  end if;
  if p_dispositivo is not null and (select count(*) from nfce_recebidas
                                      where dispositivo = p_dispositivo and recebida_em > now() - interval '1 day') >= 30 then
    raise exception 'Limite de 30 notas por dia neste aparelho.';
  end if;

  -- Loja: pelo CNPJ; senão, pela rede + CEP, cidade ou única loja da rede sem CNPJ.
  -- Rede: 1º pela raiz do CNPJ (8 primeiros dígitos = mesma empresa); 2º pelo nome fantasia ou razão social
  -- comparado com o nome ou um apelido da rede ("SENDAS DISTRIBUIDORA S/A" = Assaí).
  select id, rede_id into v_loja, v_rede from lojas where cnpj = v_cnpj;
  if v_loja is null then
    select rede_id into v_rede from rede_cnpj_raiz where raiz = left(v_cnpj, 8);
    if v_rede is null then
      v_rede := cestou_rede_por_nome(coalesce(e->>'nome', '') || ' ' || coalesce(e->>'razao_social', ''));
      if v_rede is not null and p_verificada then   -- a próxima nota da mesma empresa cai direto pela raiz
        insert into rede_cnpj_raiz (raiz, rede_id, origem) values (left(v_cnpj, 8), v_rede, 'nfce') on conflict (raiz) do nothing;
      end if;
    end if;
    if v_rede is not null then
      select array_agg(id) into v_cands from lojas
       where rede_id = v_rede and cnpj is null and cep is not null and cep = regexp_replace(coalesce(e->>'cep', ''), '\D', '', 'g');
      if coalesce(array_length(v_cands, 1), 0) <> 1 then
        select array_agg(id) into v_cands from lojas
         where rede_id = v_rede and cnpj is null and cidade is not null
           and cestou_sem_acento(coalesce(e->>'bairro', '') || ' ' || coalesce(e->>'municipio', '')) like '%' || cestou_sem_acento(cidade) || '%';
      end if;
      if coalesce(array_length(v_cands, 1), 0) <> 1 then
        select array_agg(id) into v_cands from lojas where rede_id = v_rede and cnpj is null;
      end if;
      if array_length(v_cands, 1) = 1 then v_loja := v_cands[1]; end if;
    end if;
    if p_verificada then
      if v_loja is not null then
        update lojas set cnpj = v_cnpj where id = v_loja;           -- a próxima nota já cai direto pelo CNPJ
      else
        if v_rede is null then
          insert into redes (slug, nome, plataforma)
          values (cestou_slug(coalesce(e->>'razao_social', e->>'nome', v_cnpj)),
                  initcap(lower(coalesce(e->>'razao_social', e->>'nome', 'Mercado ' || v_cnpj))), 'manual')
          on conflict (slug) do update set nome = redes.nome
          returning id into v_rede;
          insert into rede_cnpj_raiz (raiz, rede_id, origem) values (left(v_cnpj, 8), v_rede, 'nfce') on conflict (raiz) do nothing;
        end if;
        -- Loja nova sem coordenada: entra no banco já com os preços e aparece no mapa quando a equipe puser lat/lng
        insert into lojas (rede_id, id_externo_loja, nome, cnpj, endereco, cep, cidade, uf)
        values (v_rede, 'nfce-' || v_cnpj,
                (select nome from redes where id = v_rede) || coalesce(' ' || initcap(lower(nullif(e->>'bairro', ''))), ''),
                v_cnpj, nullif(e->>'endereco', ''), nullif(regexp_replace(coalesce(e->>'cep', ''), '\D', '', 'g'), ''),
                coalesce(nullif(e->>'municipio', ''), nullif(e->>'bairro', '')), coalesce(nullif(e->>'uf', ''), v_uf))
        returning id into v_loja;
        v_nova := true;
      end if;
    elsif v_loja is not null then
      v_loja := null;   -- texto colado não liga CNPJ a loja: o relato guarda o CNPJ e a equipe confere
    end if;
  end if;

  for it in select value from jsonb_array_elements(coalesce(p_nota->'itens', '[]'::jsonb)) loop
    v_preco := round((it->>'preco_pago')::numeric, 2);
    v_desc  := nullif(trim(it->>'descricao'), '');
    continue when v_preco is null or v_preco <= 0 or v_preco > 10000 or v_desc is null;
    v_gtin := cestou_gtin14(it->>'ean');
    v_cod  := nullif(trim(it->>'codigo_loja'), '');
    v_peso := coalesce((it->>'por_peso')::boolean, false);
    v_cqtd := (it->>'conteudo_qtd')::numeric;
    v_cun  := nullif(it->>'conteudo_un', '');
    v_prod := null;

    -- Produto: EAN; código da loja já visto nesta rede; nome quase igual (mesma embalagem)
    if v_gtin is not null then select id into v_prod from produtos where gtin = v_gtin; end if;
    if v_prod is null and v_cod is not null and v_rede is not null then
      select produto_id into v_prod from produtos_rede where rede_id = v_rede and id_externo_produto = 'nfce:' || v_cod;
    end if;
    if v_prod is null then
      select p.id into v_prod from produtos p
       where p.por_peso = v_peso
         and similarity(p.nome_busca, cestou_sem_acento(v_desc)) >= 0.8
         and (v_cqtd is null or p.conteudo_qtd is null or (p.conteudo_un = v_cun and p.conteudo_qtd = v_cqtd))
       order by similarity(p.nome_busca, cestou_sem_acento(v_desc)) desc
       limit 1;
    end if;
    if v_prod is not null then n_casados := n_casados + 1; end if;

    if p_verificada then
      if v_prod is null then
        insert into produtos (gtin, codigo_interno, nome, categoria, unidade, por_peso, revisar, conteudo_qtd, conteudo_un)
        values (v_gtin, case when v_gtin is null then cestou_codigo_interno(v_desc, v_peso) end, v_desc,
                cestou_departamento_ncm(it->>'ncm'), case when v_peso then 'KG' else 'UN' end, v_peso, true, v_cqtd, v_cun)
        on conflict do nothing
        returning id into v_prod;
        if v_prod is null then   -- mesmo código CST de outro produto: usa o que já existe
          select id into v_prod from produtos
           where (v_gtin is not null and gtin = v_gtin) or (v_gtin is null and codigo_interno = cestou_codigo_interno(v_desc, v_peso));
        else
          n_novos := n_novos + 1;
        end if;
      end if;
      if v_cod is not null then
        insert into produtos_rede (rede_id, id_externo_produto, produto_id, nome_na_rede)
        values (v_rede, 'nfce:' || v_cod, v_prod, v_desc)
        on conflict (rede_id, id_externo_produto) do update set visto_em = now();
      end if;
      -- nota velha não sobrescreve preço de nota mais nova (o histórico sai pelo trigger de precos)
      insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em)
      values (v_loja, v_prod, 'nfce', v_preco, v_em)
      on conflict (loja_id, produto_id, fonte) do update
        set preco_atual = excluded.preco_atual, coletado_em = excluded.coletado_em, disponivel = true
        where precos.coletado_em <= excluded.coletado_em;
      if found then n_precos := n_precos + 1; end if;
    else
      insert into reportes_preco (origem, loja_id, cnpj, produto_id, gtin, descricao, preco_visto,
                                  chave_nfce, n_item, dispositivo, visto_em)
      values ('nfce_texto', v_loja, v_cnpj, v_prod, v_gtin, left(v_desc, 200), v_preco,
              v_chave, coalesce((it->>'n')::int, n_itens + 1), p_dispositivo, v_em)
      on conflict do nothing;
    end if;
    n_itens := n_itens + 1;
  end loop;

  if p_verificada then   -- a leitura pela SEFAZ resolve os relatos de texto colado da mesma nota
    update reportes_preco set status = 'aceito' where chave_nfce = v_chave and origem = 'nfce_texto' and status = 'pendente';
  end if;

  insert into nfce_recebidas (chave, uf, cnpj, loja_id, emitida_em, itens_importados, verificada, dispositivo, status)
  values (v_chave, v_uf, v_cnpj, v_loja, v_em, n_itens, p_verificada, p_dispositivo, 'lida')
  on conflict (chave) do update
    set loja_id = excluded.loja_id, emitida_em = excluded.emitida_em, itens_importados = excluded.itens_importados,
        verificada = excluded.verificada, status = 'lida', mensagem = null;

  return jsonb_build_object(
    'ja_importada', false, 'chave', v_chave, 'verificada', p_verificada,
    'loja_id', v_loja, 'loja', (select nome from lojas where id = v_loja),
    'rede', (select r.nome from redes r where r.id = coalesce((select rede_id from lojas where id = v_loja), v_rede)),
    'loja_nova', v_nova, 'loja_no_mapa', coalesce((select lat is not null from lojas where id = v_loja), false),
    'itens_lidos', n_itens, 'itens_casados', n_casados, 'produtos_novos', n_novos, 'precos_atualizados', n_precos);
end $$;

revoke execute on function cestou_registrar_nfce(jsonb, boolean, uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function cestou_registrar_nfce(jsonb, boolean, uuid) from anon, authenticated';
    execute 'grant execute on function cestou_registrar_nfce(jsonb, boolean, uuid) to service_role';
  end if;
end $$;
