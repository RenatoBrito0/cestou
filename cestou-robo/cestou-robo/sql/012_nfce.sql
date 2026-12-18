-- =====================================================================
-- Cestou · 012: leitura da NFC-e (cupom fiscal) pela Edge Function ler-nfce
--
-- Fluxo: a pessoa lê o QR Code no app, abre a nota na SEFAZ (passa pela verificação ela mesma) e
-- compartilha o link da nota detalhada com o Cestou. A Edge Function abre esse link, lê os itens
-- (src/nfce.ts do robô), descarta a página e chama cestou_registrar_nfce com a chave service_role.
--
--   verificada = true  (link da SEFAZ): preço entra direto em precos com fonte 'nfce' e a data de
--                      emissão; a loja é achada ou cadastrada pelo CNPJ; produto novo é cadastrado.
--   verificada = false (texto colado):  não dá para provar que veio da SEFAZ, então os itens entram
--                      como relato (reportes_preco, origem 'nfce_texto') para a equipe conferir.
--
-- nfce_recebidas guarda uma linha por nota (chave de 44 dígitos): bloqueia importação repetida e
-- limita 30 notas por dia por aparelho. Nunca guarda o link nem a página da nota.
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008, 009, 010, 011, 012. Pode rodar de novo.
-- =====================================================================

create table if not exists nfce_recebidas (
  chave             varchar(44) primary key,
  uf                char(2) not null,
  cnpj              varchar(14) not null,
  loja_id           uuid references lojas(id) on delete set null,
  emitida_em        timestamptz,
  itens_importados  integer not null default 0,
  verificada        boolean not null default false,
  dispositivo       uuid,
  status            text not null default 'lida' check (status in ('pendente','lida','erro')),
  mensagem          text,
  recebida_em       timestamptz not null default now()
);
-- Versão anterior (010): fila com o endereço do QR Code. O endereço deixa de ser guardado.
alter table nfce_recebidas add column if not exists loja_id uuid references lojas(id) on delete set null;
alter table nfce_recebidas add column if not exists emitida_em timestamptz;
alter table nfce_recebidas add column if not exists itens_importados integer not null default 0;
alter table nfce_recebidas add column if not exists verificada boolean not null default false;
alter table nfce_recebidas drop column if exists url;
create index if not exists nfce_recebidas_disp on nfce_recebidas (dispositivo, recebida_em);
alter table nfce_recebidas enable row level security;   -- sem policy: ninguém lê pela API
drop function if exists cestou_enviar_nfce(text, uuid);

-- Relato vindo de texto colado da nota (precisa de conferência; não vira preço sozinho)
alter table reportes_preco drop constraint if exists reportes_preco_origem_check;
alter table reportes_preco add constraint reportes_preco_origem_check
  check (origem in ('nfce','nfce_texto','nfce_revisao','etiqueta_ocr','divergencia'));   -- nfce_revisao: 017

-- ---------------------------------------------------------------------
-- Departamento pelo NCM do item (produto novo vindo da nota). Os mais específicos primeiro.
-- ---------------------------------------------------------------------
create or replace function cestou_departamento_ncm(p_ncm text) returns text
language sql immutable as $$
  select case
    when n ~ '^0407' then 'Hortifrúti'                                   -- ovos
    when n ~ '^040[1-6]' then 'Laticínios'                               -- leite, creme, iogurte, manteiga, queijo
    when n ~ '^(02|03|160[1-5])' then 'Carnes e Frios'                   -- carnes, peixes, embutidos, preparações
    when n ~ '^(0713|10)' then 'Grãos'                                   -- feijão e leguminosas secas, arroz, milho
    when n ~ '^(07|08)' then 'Hortifrúti'
    when n ~ '^(04|09|11|15|17|18|19|20|21)' then 'Mercearia'             -- mel, café, farinhas, óleos, açúcar, massas...
    when n ~ '^22' then 'Bebidas'
    when n ~ '^2309' then 'Pet Shop'
    when n ~ '^(3304|3305|3306|3307|3401|481810|960321|9619)' then 'Higiene'
    when n ~ '^(3402|3405|3808|4818|3923|3924|9603)' then 'Limpeza'
  end
  from (select regexp_replace(coalesce(p_ncm, ''), '\D', '', 'g') as n) x
$$;

-- "Sendas Distribuidora S/A" -> "sendas-distribuidora-s-a"
create or replace function cestou_slug(t text) returns text
language sql immutable as $$
  select trim(both '-' from regexp_replace(cestou_sem_acento(coalesce(t, '')), '[^a-z0-9]+', '-', 'g'))
$$;

-- ---------------------------------------------------------------------
-- Registra uma nota lida. p_nota = saída de lerNfceDetalhadaDF / lerTextoNfce (src/nfce.ts).
-- Só a Edge Function (service_role) chama: o app nunca manda itens direto para o banco.
-- ---------------------------------------------------------------------
drop function if exists cestou_registrar_nfce(jsonb);
create or replace function cestou_registrar_nfce(p_nota jsonb, p_verificada boolean, p_dispositivo uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_chave   text := regexp_replace(coalesce(p_nota->>'chave', ''), '\D', '', 'g');
  v_uf      text := case left(regexp_replace(coalesce(p_nota->>'chave', ''), '\D', '', 'g'), 2) when '53' then 'DF' when '52' then 'GO' end;
  v_cnpj    text;
  v_em      timestamptz;
  e         jsonb := coalesce(p_nota->'emitente', '{}'::jsonb);
  v_nomes   text;   -- nome fantasia + razão social, sem acento, para achar a rede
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

  -- Loja: pelo CNPJ; senão, pela rede (nome na nota) + CEP, cidade ou única loja da rede sem CNPJ
  select id, rede_id into v_loja, v_rede from lojas where cnpj = v_cnpj;
  if v_loja is null then
    v_nomes := ' ' || regexp_replace(cestou_sem_acento(coalesce(e->>'nome', '') || ' ' || coalesce(e->>'razao_social', '')), '[^a-z0-9]+', ' ', 'g') || ' ';
    select r.id into v_rede from redes r
     where v_nomes like '% ' || regexp_replace(cestou_sem_acento(r.nome), '[^a-z0-9]+', ' ', 'g') || ' %'
     order by length(r.nome) desc limit 1;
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

-- Conferência:
-- select chave, uf, verificada, itens_importados, emitida_em, recebida_em from nfce_recebidas order by recebida_em desc limit 20;
-- Lojas cadastradas pela nota que ainda não estão no mapa (preencher lat/lng):
-- select l.nome, l.cnpj, l.endereco, l.cep, l.cidade from lojas l where l.lat is null order by l.criado_em desc;
