-- =====================================================================
-- Cestou · 017: Primor Ceilândia (nota da "Bravo Comércio de Alimentos") e revisão de rede/loja nova da nota
--
-- O caso: a nota do Primor Ceilândia vem com a razão social "BRAVO COMERCIO DE ALIMENTOS LTDA"
-- (CNPJ 53.983.913/0001-31). O banco não achou o Primor e criou a rede "Bravo..." com uma loja
-- nova, sem coordenada. É a mesma loja que já existia como "Primor Ceilândia" (cei-01).
--
-- 1. Rede Primor ganha os apelidos "Bravo Comércio de Alimentos" e a raiz 53983913.
-- 2. Primor Ceilândia: endereço, CEP, CNPJ e coordenada conferidos (manual).
-- 3. A loja e a rede "Bravo..." são juntadas à cei-01 e ao Primor e somem
--    (cestou_juntar_loja e cestou_juntar_rede, que a equipe também usa daqui em diante).
-- 4. Daqui em diante, rede criada por nota nasce com redes.revisar = true; o nome fantasia e a
--    razão social da nota ficam em redes_revisao (não legível pelo app). No app, a loja aparece
--    com o nome fantasia da nota, nunca com a razão social completa.
-- 5. Antes de criar loja nova por nota: se já existe loja sem CNPJ com o mesmo CEP, na mesma quadra
--    (QNM 33, QNN 30...) ou a menos de 150 m (quando a nota traz coordenada), a loja não é criada;
--    a nota fica em revisão sugerindo essa loja e os preços esperam (reportes_preco 'nfce_revisao').
--    A equipe confirma com cestou_confirmar_nfce(chave).
-- 6. v_revisao: redes em revisão, lojas sem coordenada e notas com loja a confirmar.
--
-- Ordem: depois do 016. Pode rodar de novo. Se rodar o 012 ou o 013 de novo, rode este depois
-- (eles trazem versões antigas de cestou_registrar_nfce).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Colunas e tabela de revisão
-- ---------------------------------------------------------------------
alter table redes add column if not exists revisar boolean not null default false;

-- Nome fantasia e razão social da nota que criou a rede. Fica fora de "redes" (que o app lê):
-- razão social de MEI traz nome e CPF do dono.
create table if not exists redes_revisao (
  rede_id        uuid primary key references redes(id) on delete cascade,
  nome_fantasia  text,
  razao_social   text,
  cnpj           varchar(14),
  criado_em      timestamptz not null default now()
);
alter table redes_revisao enable row level security;   -- sem policy: ninguém lê pela API

alter table nfce_recebidas add column if not exists revisar boolean not null default false;
alter table nfce_recebidas add column if not exists loja_sugerida uuid references lojas(id) on delete set null;
alter table nfce_recebidas add column if not exists motivo_revisao text;
-- Só da nota em revisão (para a equipe achar a loja): nome fantasia, razão social, endereço, CEP. Apagado ao confirmar.
alter table nfce_recebidas add column if not exists emitente jsonb;

alter table reportes_preco drop constraint if exists reportes_preco_origem_check;
alter table reportes_preco add constraint reportes_preco_origem_check
  check (origem in ('nfce','nfce_texto','nfce_revisao','etiqueta_ocr','divergencia'));

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on redes_revisao from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Nome para mostrar no app: o nome fantasia; sem ele, a razão social sem números (CPF do MEI)
-- e sem LTDA, S/A, ME, EPP, EIRELI. "BRAVO COMERCIO DE ALIMENTOS LTDA" -> "Bravo Comercio De Alimentos"
-- ---------------------------------------------------------------------
create or replace function cestou_nome_comercial(p_fantasia text, p_razao text) returns text
language plpgsql immutable as $$
declare t text := nullif(trim(p_fantasia), '');
begin
  if t is null then t := regexp_replace(coalesce(p_razao, ''), '[0-9]+', ' ', 'g'); end if;   -- CPF do MEI
  for i in 1..3 loop   -- "EIRELI - ME", "LTDA ME"
    t := regexp_replace(t, '[\s.,-]+(ltda|s\s*/\s*a|s\.?\s*a\.?|me|epp|eireli|mei)[\s.]*$', '', 'i');
  end loop;
  t := trim(both ' .,-/' from regexp_replace(t, '\s+', ' ', 'g'));
  return nullif(initcap(lower(t)), '');
end $$;

-- Quadra do DF no endereço: "QD QNM 33 LOTE E 0" e "QNM 33, Área Especial E" -> 'qnm 33'.
-- Só siglas de quadra (QNM, QNN, EQNP, CNM, QSA...); "Quadra 45", "QD 22" e "BR-070" não contam.
create or replace function cestou_quadra(p_endereco text) returns text
language sql immutable set search_path = public, extensions as $$
  select m[2] || ' ' || ltrim(m[3], '0')
    from regexp_matches(cestou_sem_acento(coalesce(p_endereco, '')), '(^|[^a-z0-9])([a-z]{2,4}) ?([0-9]{1,3})(?![0-9])', 'g') as m
   where m[2] ~ '^(q|eq|c)[a-z]' and m[2] not in ('qd', 'cj', 'cs', 'cx', 'cond')
   limit 1
$$;

-- Loja já cadastrada (sem CNPJ) que deve ser a da nota: mesmo CEP, mesma quadra na mesma UF ou a menos de 150 m.
-- Loja com outro CNPJ é outra empresa: não entra. Rede da nota já conhecida (raiz ou nome): só loja dessa rede
-- (Assaí e Dia a Dia QNM 11 ficam a 120 m, na mesma quadra).
create or replace function cestou_loja_perto_da_nota(p_emit jsonb, p_uf text, p_rede uuid default null) returns uuid
language sql stable set search_path = public, extensions as $$
  with n as (
    select nullif(regexp_replace(coalesce(p_emit->>'cep', ''), '\D', '', 'g'), '') as cep,
           cestou_quadra(p_emit->>'endereco') as quadra,
           case when p_emit->>'lat' ~ '^-?[0-9]+(\.[0-9]+)?$' then (p_emit->>'lat')::float8 end as lat,
           case when p_emit->>'lng' ~ '^-?[0-9]+(\.[0-9]+)?$' then (p_emit->>'lng')::float8 end as lng
  ), c as (
    select l.id, l.criado_em,
           (n.cep is not null and l.cep = n.cep) as mesmo_cep,
           case when n.lat is not null and l.lat is not null then cestou_dist_km(n.lat, n.lng, l.lat, l.lng) end as km,
           (n.quadra is not null and cestou_quadra(l.endereco) = n.quadra and coalesce(l.uf, p_uf) = p_uf) as mesma_quadra
      from lojas l, n
     where l.ativa and l.cnpj is null and (p_rede is null or l.rede_id = p_rede)
  )
  select id from c
   where mesmo_cep or km < 0.15 or mesma_quadra
   order by mesmo_cep desc, km nulls last, mesma_quadra desc, criado_em
   limit 1
$$;

-- ---------------------------------------------------------------------
-- Juntar duas lojas que são a mesma: tudo de p_de vai para p_para e p_de some.
-- Preço do mesmo produto e da mesma fonte nas duas: fica o mais recente (coletado_em), com o
-- histórico das duas. Endereço, CEP, CNPJ e coordenada de p_de só preenchem o que falta em p_para.
-- ---------------------------------------------------------------------
create or replace function cestou_juntar_loja(p_de uuid, p_para uuid) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  d        lojas;
  n_precos int;
begin
  if p_de = p_para then raise exception 'cestou_juntar_loja: origem e destino são a mesma loja.'; end if;
  select * into d from lojas where id = p_de;
  if not found then return jsonb_build_object('juntou', false); end if;   -- já juntada (rodar de novo)
  if not exists (select 1 from lojas where id = p_para) then raise exception 'cestou_juntar_loja: a loja de destino não existe.'; end if;

  -- Mesmo produto e fonte, destino mais recente (ou igual): o histórico da origem passa para o destino e o preço dela sai
  update historico_precos h set loja_id = p_para
    from precos o join precos x on x.loja_id = p_para and x.produto_id = o.produto_id and x.fonte = o.fonte
   where o.loja_id = p_de and x.coletado_em >= o.coletado_em
     and h.loja_id = p_de and h.produto_id = o.produto_id and h.fonte = o.fonte;
  delete from precos o using precos x
   where o.loja_id = p_de and x.loja_id = p_para and x.produto_id = o.produto_id and x.fonte = o.fonte
     and x.coletado_em >= o.coletado_em;
  -- Origem mais recente: o histórico do destino passa para a origem e o preço do destino sai
  update historico_precos h set loja_id = p_de
    from precos x join precos o on o.loja_id = p_de and o.produto_id = x.produto_id and o.fonte = x.fonte
   where x.loja_id = p_para and o.coletado_em > x.coletado_em
     and h.loja_id = p_para and h.produto_id = x.produto_id and h.fonte = x.fonte;
  delete from precos x using precos o
   where x.loja_id = p_para and o.loja_id = p_de and o.produto_id = x.produto_id and o.fonte = x.fonte
     and o.coletado_em > x.coletado_em;
  -- Sem conflito: preço e histórico mudam de loja no mesmo comando (a chave do histórico aponta para o preço)
  with h as (update historico_precos set loja_id = p_para where loja_id = p_de returning 1)
  update precos set loja_id = p_para where loja_id = p_de;
  get diagnostics n_precos = row_count;

  delete from precos_suspeitos o using precos_suspeitos x
   where o.loja_id = p_de and x.loja_id = p_para and x.produto_id = o.produto_id and x.visto_em >= o.visto_em;
  delete from precos_suspeitos x using precos_suspeitos o
   where x.loja_id = p_para and o.loja_id = p_de and o.produto_id = x.produto_id and o.visto_em > x.visto_em;
  update precos_suspeitos set loja_id = p_para where loja_id = p_de;
  update reportes_preco   set loja_id = p_para where loja_id = p_de;
  update precos_manuais   set loja_id = p_para where loja_id = p_de;
  update nfce_recebidas   set loja_id = p_para where loja_id = p_de;
  update nfce_recebidas   set loja_sugerida = p_para where loja_sugerida = p_de;

  delete from lojas where id = p_de;
  update lojas l
     set cnpj     = coalesce(l.cnpj, d.cnpj),
         endereco = coalesce(l.endereco, d.endereco),
         cep      = coalesce(l.cep, d.cep),
         cidade   = coalesce(l.cidade, d.cidade),
         uf       = coalesce(l.uf, d.uf),
         coord_origem = case when l.lat is null and d.lat is not null then d.coord_origem else l.coord_origem end,
         lng      = case when l.lat is null and d.lat is not null then d.lng else l.lng end,
         lat      = coalesce(l.lat, d.lat)
   where l.id = p_para;
  return jsonb_build_object('juntou', true, 'loja', d.nome, 'precos_movidos', n_precos);
end $$;

-- Juntar duas redes: lojas, produtos_rede, coleta, raiz do CNPJ e apelidos vão para p_para e p_de some.
-- Loja com o nome da rede velha no começo ganha o nome da rede nova ("Bravo... Ceilandia Sul" -> "Primor Ceilandia Sul").
create or replace function cestou_juntar_rede(p_de uuid, p_para uuid) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  d       redes;
  v_nome  text;
  v_extra text[];
  n_lojas int;
begin
  if p_de = p_para then raise exception 'cestou_juntar_rede: origem e destino são a mesma rede.'; end if;
  select * into d from redes where id = p_de;
  if not found then return jsonb_build_object('juntou', false); end if;
  select nome into v_nome from redes where id = p_para;
  if v_nome is null then raise exception 'cestou_juntar_rede: a rede de destino não existe.'; end if;

  update lojas set rede_id = p_para,
                   nome = case when nome like d.nome || '%' then v_nome || substr(nome, length(d.nome) + 1) else nome end
   where rede_id = p_de;
  get diagnostics n_lojas = row_count;
  insert into produtos_rede (rede_id, id_externo_produto, produto_id, sku, nome_na_rede, url, visto_em)
  select p_para, id_externo_produto, produto_id, sku, nome_na_rede, url, visto_em from produtos_rede where rede_id = p_de
  on conflict (rede_id, id_externo_produto) do nothing;
  delete from produtos_rede where rede_id = p_de;
  delete from coleta_config c using coleta_config x
   where c.rede_id = p_de and x.rede_id = p_para and x.id_externo_loja = c.id_externo_loja;
  update coleta_config set rede_id = p_para where rede_id = p_de;
  update coletas set rede_id = p_para where rede_id = p_de;
  update rede_cnpj_raiz set rede_id = p_para where rede_id = p_de;
  -- Nome fantasia e razão social da nota viram apelidos (a próxima nota com esse nome cai na rede certa)
  select array(select distinct x from unnest(array[rr.nome_fantasia, rr.razao_social]) x where nullif(trim(x), '') is not null)
    into v_extra from redes_revisao rr where rr.rede_id = p_de;
  update redes r set apelidos = r.apelidos || array(select x from unnest(coalesce(v_extra, '{}')) x where x <> all (r.apelidos) and x <> r.nome)
   where r.id = p_para;
  delete from redes where id = p_de;   -- redes_revisao sai junto (on delete cascade)
  return jsonb_build_object('juntou', true, 'rede', d.nome, 'lojas_movidas', n_lojas);
end $$;

-- ---------------------------------------------------------------------
-- 1 a 3: Primor Ceilândia
-- ---------------------------------------------------------------------
insert into redes (slug, nome, plataforma, apelidos) values
  ('primor', 'Primor', 'manual', array['Bravo Comércio de Alimentos', 'Bravo Comercio de Alimentos'])
on conflict (slug) do update   -- só acrescenta o apelido que falta
  set apelidos = redes.apelidos || array(select x from unnest(excluded.apelidos) x where x <> all (redes.apelidos));

do $$
declare
  v_primor uuid := (select id from redes where slug = 'primor');
  v_loja   uuid;
  v_perto  text;
  r        record;
begin
  select id into v_loja from lojas where rede_id = v_primor and id_externo_loja = 'cei-01';
  if v_loja is null then
    insert into lojas (rede_id, id_externo_loja, nome, cidade, uf)
    values (v_primor, 'cei-01', 'Primor Ceilândia', 'Ceilândia', 'DF') returning id into v_loja;
  end if;

  -- Loja criada pela nota (o CNPJ do Primor Ceilândia em outra loja): tudo vai para a cei-01
  for r in select id from lojas where cnpj = '53983913000131' and id <> v_loja loop
    perform cestou_juntar_loja(r.id, v_loja);
  end loop;
  -- Rede criada pela nota (pela raiz do CNPJ ou pelo slug da razão social): tudo vai para o Primor
  for r in select rede_id as id from rede_cnpj_raiz where raiz = '53983913' and rede_id <> v_primor
           union
           select id from redes where slug like 'bravo-comercio-de-alimentos%' and id <> v_primor loop
    perform cestou_juntar_rede(r.id, v_primor);
  end loop;

  insert into rede_cnpj_raiz (raiz, rede_id, origem) values ('53983913', v_primor, 'manual')
  on conflict (raiz) do update set rede_id = excluded.rede_id, origem = 'manual';

  update lojas
     set endereco = 'QNM 33, Área Especial E, Parte B, Ceilândia Sul',
         cep = '72215335', cnpj = '53983913000131', cidade = 'Ceilândia', uf = 'DF',
         lat = -15.832265, lng = -48.089958, coord_origem = 'manual', ativa = true
   where id = v_loja;
  update redes set revisar = false where id = v_primor;

  select nome into v_perto from lojas
   where ativa and id <> v_loja and lat is not null and cestou_dist_km(lat, lng, -15.832265, -48.089958) < 0.05
   limit 1;
  if v_perto is not null then
    raise exception '017: o Primor Ceilândia ficaria a menos de 50 m de "%". Nada foi gravado.', v_perto;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. A equipe confirma a loja de uma nota em revisão (a sugerida, ou outra que ela escolher/cadastrar):
--    o CNPJ da nota passa a apontar para a loja e os preços esperando viram preço 'nfce'.
--    select cestou_confirmar_nfce('5326...');                -- aceita a loja sugerida
--    select cestou_confirmar_nfce('5326...', '<id da loja>'); -- outra loja
-- ---------------------------------------------------------------------
create or replace function cestou_confirmar_nfce(p_chave text, p_loja uuid default null) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  n        nfce_recebidas;
  v_loja   uuid;
  v_cnpj   text;
  v_rede   uuid;
  n_precos int;
begin
  select * into n from nfce_recebidas where chave = regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
  if not found then raise exception 'Nota não encontrada.'; end if;
  if not n.revisar then return jsonb_build_object('confirmada', false, 'motivo', 'a nota não está em revisão'); end if;
  v_loja := coalesce(p_loja, n.loja_sugerida);
  select cnpj, rede_id into v_cnpj, v_rede from lojas where id = v_loja;
  if v_rede is null then raise exception 'Escolha a loja da nota (cestou_confirmar_nfce(chave, loja_id)).'; end if;
  if v_cnpj is not null and v_cnpj <> n.cnpj then
    raise exception 'A loja escolhida já tem outro CNPJ (%). Confira se é a loja certa.', v_cnpj;
  end if;
  if exists (select 1 from lojas where cnpj = n.cnpj and id <> v_loja) then
    raise exception 'Outra loja já tem o CNPJ % desta nota: junte as duas com cestou_juntar_loja.', n.cnpj;
  end if;

  update lojas set cnpj = n.cnpj where id = v_loja and cnpj is null;   -- a próxima nota cai direto
  insert into rede_cnpj_raiz (raiz, rede_id, origem) values (left(n.cnpj, 8), v_rede, 'nfce') on conflict (raiz) do nothing;
  insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em)
  select distinct on (produto_id) v_loja, produto_id, 'nfce', preco_visto, visto_em
    from reportes_preco
   where chave_nfce = n.chave and origem = 'nfce_revisao' and status = 'pendente' and produto_id is not null
   order by produto_id, n_item desc
  on conflict (loja_id, produto_id, fonte) do update
    set preco_atual = excluded.preco_atual, coletado_em = excluded.coletado_em, disponivel = true
    where precos.coletado_em <= excluded.coletado_em;
  get diagnostics n_precos = row_count;
  update reportes_preco set status = 'aceito', loja_id = v_loja
   where chave_nfce = n.chave and origem = 'nfce_revisao' and status = 'pendente';
  update nfce_recebidas
     set loja_id = v_loja, status = 'lida', revisar = false, loja_sugerida = null, motivo_revisao = null, emitente = null
   where chave = n.chave;
  return jsonb_build_object('confirmada', true, 'loja', (select nome from lojas where id = v_loja), 'precos_atualizados', n_precos);
end $$;

-- ---------------------------------------------------------------------
-- cestou_registrar_nfce: igual à do 013, mais a revisão (rede nova marcada; loja perto = nota em revisão)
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
  v_sug     uuid;      -- loja já cadastrada que deve ser a da nota (nota fica em revisão)
  v_motivo  text;
  v_nome    text;      -- nome para o app: nome fantasia da nota (sem ele, a razão social limpa)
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
  if found and (v_reg.status = 'lida' or v_reg.revisar) and (v_reg.verificada or not p_verificada) then
    return jsonb_build_object('ja_importada', true, 'chave', v_chave, 'verificada', v_reg.verificada,
      'em_revisao', v_reg.revisar, 'loja_id', v_reg.loja_id, 'loja', (select nome from lojas where id = v_reg.loja_id),
      'itens_importados', v_reg.itens_importados);
  end if;
  if p_dispositivo is not null and (select count(*) from nfce_recebidas
                                      where dispositivo = p_dispositivo and recebida_em > now() - interval '1 day') >= 30 then
    raise exception 'Limite de 30 notas por dia neste aparelho.';
  end if;

  v_nome := coalesce(cestou_nome_comercial(e->>'nome', e->>'razao_social'), 'Mercado ' || v_cnpj);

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
        -- Antes de criar: loja sem CNPJ no mesmo CEP, na mesma quadra ou a menos de 150 m é provavelmente esta
        v_sug := cestou_loja_perto_da_nota(e, v_uf, v_rede);
        if v_sug is not null then
          select format('Loja nova da nota (%s, CNPJ %s) parece ser "%s": mesmo CEP, mesma quadra ou a menos de 150 m.',
                        v_nome, v_cnpj, l.nome) into v_motivo from lojas l where l.id = v_sug;
        else
          if v_rede is null then
            insert into redes (slug, nome, plataforma, revisar)
            values (cestou_slug(v_nome) || '-' || left(v_cnpj, 8), v_nome, 'manual', true)   -- slug é público: nunca a razão social (CPF do MEI)
            on conflict (slug) do update set nome = redes.nome
            returning id into v_rede;
            insert into redes_revisao (rede_id, nome_fantasia, razao_social, cnpj)
            values (v_rede, nullif(trim(e->>'nome'), ''), nullif(trim(e->>'razao_social'), ''), v_cnpj)
            on conflict (rede_id) do nothing;
            insert into rede_cnpj_raiz (raiz, rede_id, origem) values (left(v_cnpj, 8), v_rede, 'nfce') on conflict (raiz) do nothing;
          end if;
          -- Loja nova sem coordenada: entra no banco já com os preços e aparece no mapa quando a equipe puser lat/lng.
          -- Rede em revisão: a loja leva o nome fantasia da nota, não a razão social.
          insert into lojas (rede_id, id_externo_loja, nome, cnpj, endereco, cep, cidade, uf)
          values (v_rede, 'nfce-' || v_cnpj,
                  (select case when r.revisar then v_nome else r.nome end from redes r where r.id = v_rede)
                    || coalesce(' ' || initcap(lower(nullif(e->>'bairro', ''))), ''),
                  v_cnpj, nullif(e->>'endereco', ''), nullif(regexp_replace(coalesce(e->>'cep', ''), '\D', '', 'g'), ''),
                  coalesce(nullif(e->>'municipio', ''), nullif(e->>'bairro', '')), coalesce(nullif(e->>'uf', ''), v_uf))
          returning id into v_loja;
          v_nova := true;
        end if;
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
      if v_cod is not null and v_rede is not null then
        insert into produtos_rede (rede_id, id_externo_produto, produto_id, nome_na_rede)
        values (v_rede, 'nfce:' || v_cod, v_prod, v_desc)
        on conflict (rede_id, id_externo_produto) do update set visto_em = now();
      end if;
      if v_sug is not null then
        -- loja a confirmar: o preço espera a equipe (cestou_processar_reportes não aceita 'nfce_revisao')
        insert into reportes_preco (origem, loja_id, cnpj, produto_id, gtin, descricao, preco_visto,
                                    chave_nfce, n_item, dispositivo, visto_em)
        values ('nfce_revisao', v_sug, v_cnpj, v_prod, v_gtin, left(v_desc, 200), v_preco,
                v_chave, coalesce((it->>'n')::int, n_itens + 1), p_dispositivo, v_em)
        on conflict do nothing;
      else
        -- nota velha não sobrescreve preço de nota mais nova (o histórico sai pelo trigger de precos)
        insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em)
        values (v_loja, v_prod, 'nfce', v_preco, v_em)
        on conflict (loja_id, produto_id, fonte) do update
          set preco_atual = excluded.preco_atual, coletado_em = excluded.coletado_em, disponivel = true
          where precos.coletado_em <= excluded.coletado_em;
        if found then n_precos := n_precos + 1; end if;
      end if;
    else
      insert into reportes_preco (origem, loja_id, cnpj, produto_id, gtin, descricao, preco_visto,
                                  chave_nfce, n_item, dispositivo, visto_em)
      values ('nfce_texto', v_loja, v_cnpj, v_prod, v_gtin, left(v_desc, 200), v_preco,
              v_chave, coalesce((it->>'n')::int, n_itens + 1), p_dispositivo, v_em)
      on conflict do nothing;
    end if;
    n_itens := n_itens + 1;
  end loop;

  if p_verificada and v_sug is null then   -- a leitura pela SEFAZ resolve os relatos de texto colado da mesma nota
    update reportes_preco set status = 'aceito'
     where chave_nfce = v_chave and origem = 'nfce_texto' and status = 'pendente';
  end if;

  insert into nfce_recebidas (chave, uf, cnpj, loja_id, emitida_em, itens_importados, verificada, dispositivo, status,
                              revisar, loja_sugerida, motivo_revisao, emitente)
  values (v_chave, v_uf, v_cnpj, v_loja, v_em, n_itens, p_verificada, p_dispositivo,
          case when v_sug is null then 'lida' else 'pendente' end, v_sug is not null, v_sug, v_motivo,
          case when v_sug is not null then jsonb_strip_nulls(jsonb_build_object(
            'nome', e->>'nome', 'razao_social', e->>'razao_social', 'endereco', e->>'endereco',
            'bairro', e->>'bairro', 'cep', e->>'cep', 'municipio', e->>'municipio', 'uf', e->>'uf')) end)
  on conflict (chave) do update
    set loja_id = excluded.loja_id, emitida_em = excluded.emitida_em, itens_importados = excluded.itens_importados,
        verificada = excluded.verificada, status = excluded.status, mensagem = null,
        revisar = excluded.revisar, loja_sugerida = excluded.loja_sugerida,
        motivo_revisao = excluded.motivo_revisao, emitente = excluded.emitente;

  return jsonb_build_object(
    'ja_importada', false, 'chave', v_chave, 'verificada', p_verificada,
    'loja_id', v_loja, 'loja', (select nome from lojas where id = v_loja),
    'rede', (select r.nome from redes r where r.id = coalesce((select rede_id from lojas where id = v_loja), v_rede)),
    'loja_nova', v_nova, 'loja_no_mapa', coalesce((select lat is not null from lojas where id = v_loja), false),
    'em_revisao', v_sug is not null,
    'itens_lidos', n_itens, 'itens_casados', n_casados, 'produtos_novos', n_novos, 'precos_atualizados', n_precos);
end $$;

-- ---------------------------------------------------------------------
-- 6. O que a equipe precisa revisar (SQL Editor do Supabase):  select * from v_revisao;
-- ---------------------------------------------------------------------
create or replace view v_revisao with (security_invoker = true) as
select 'rede nova da nota' as o_que, r.id::text as id, r.nome, rr.nome_fantasia, rr.razao_social, rr.cnpj,
       null::text as endereco, null::text as cep, null::text as loja_sugerida,
       (select count(*) from lojas l where l.rede_id = r.id)::int as quantos, r.criado_em as desde,
       'juntar: select cestou_juntar_rede(id, <id da rede certa>); rede nova mesmo: update redes set revisar = false, nome = ... where id = ...' as como_resolver
  from redes r left join redes_revisao rr on rr.rede_id = r.id
 where r.revisar
union all
select 'loja sem coordenada', l.id::text, l.nome, null, null, l.cnpj, l.endereco, l.cep, null,
       (select count(*) from precos p where p.loja_id = l.id)::int, l.criado_em,
       'update lojas set lat = ..., lng = ..., coord_origem = ''manual'' where id = ...; mesma loja de outra: select cestou_juntar_loja(id, <id da certa>)'
  from lojas l
 where l.ativa and l.lat is null
union all
select 'nota com loja a confirmar', n.chave, coalesce(n.emitente->>'nome', n.emitente->>'razao_social'), n.emitente->>'nome',
       n.emitente->>'razao_social', n.cnpj, n.emitente->>'endereco', n.emitente->>'cep', s.nome,
       n.itens_importados, n.recebida_em,
       'select cestou_confirmar_nfce(id); outra loja: select cestou_confirmar_nfce(id, <id da loja>)'
  from nfce_recebidas n left join lojas s on s.id = n.loja_sugerida
 where n.revisar;

-- ---------------------------------------------------------------------
-- Permissões: só o banco (SQL Editor) e a Edge Function
-- ---------------------------------------------------------------------
revoke all on v_revisao from public;
revoke execute on function cestou_juntar_loja(uuid, uuid), cestou_juntar_rede(uuid, uuid),
                           cestou_confirmar_nfce(text, uuid), cestou_loja_perto_da_nota(jsonb, text, uuid),
                           cestou_registrar_nfce(jsonb, boolean, uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on v_revisao from anon, authenticated';
    execute 'revoke execute on function cestou_juntar_loja(uuid, uuid), cestou_juntar_rede(uuid, uuid),
                     cestou_confirmar_nfce(text, uuid), cestou_loja_perto_da_nota(jsonb, text, uuid),
                     cestou_registrar_nfce(jsonb, boolean, uuid) from anon, authenticated';
    execute 'grant execute on function cestou_registrar_nfce(jsonb, boolean, uuid) to service_role';
  end if;
end $$;

-- Conferência:
-- select * from v_revisao order by desde desc;
-- select l.nome, l.endereco, l.cep, l.cnpj, l.lat, l.lng, l.coord_origem, (select count(*) from precos p where p.loja_id = l.id) as precos
--   from lojas l join redes r on r.id = l.rede_id where r.slug = 'primor';
