-- =====================================================================
-- Cestou · 006: filiais reais do piloto (fonte única do cadastro de lojas)
-- Ceilândia · Taguatinga/Águas Claras · Águas Lindas
--
-- COMO PREENCHER (por filial):
--   endereco / cep : fachada ou Google Maps
--   cnpj           : está no cupom fiscal da própria filial (14 dígitos, só números)
--   lat / lng      : Google Maps > clique direito na loja > clicar nas coordenadas (copia "-15.8xx, -48.1xx")
--   id_externo     : Atacadão = seller da filial (ex.: 'atacadaobr343', está no "channel" das chamadas /api/graphql);
--                    Super Adega = valor do header X-IB-Store-Id das chamadas a api.ibecom.com.br;
--                    redes manuais = qualquer código único (ex.: 'cei-01')
--
-- Linha com lat = 0 NÃO é gravada (filial sem coordenada não aparece no ranking).
-- Pode rodar de novo quantas vezes quiser: insere o que falta e atualiza o resto pelo nome.
-- As "pistas" nos comentários vieram de busca na web e NÃO foram conferidas.
-- =====================================================================

insert into redes (slug, nome, plataforma, site) values
  ('atacadao',    'Atacadão',    'faststore', 'https://www.atacadao.com.br'),
  ('super-adega', 'Super Adega', 'json',      'https://www.superadega.com.br'),
  ('supercei',    'Supercei',    'manual', null),
  ('primor',      'Primor',      'manual', null),
  ('sao-jorge',   'São Jorge',   'manual', null)
on conflict (slug) do update set plataforma = excluded.plataforma, site = coalesce(excluded.site, redes.site);

with v(slug, id_externo, nome, endereco, cidade, uf, cep, cnpj, lat, lng) as (values
  -- Atacadão (Carrefour). Atenção: "Atacadão Dia a Dia" é OUTRA rede.
  -- Sellers confirmados em 09/12/2026 pelo seletor de CEP do site:
  --   atacadaobr295 = polo Sul/Oeste DF (CEPs do Recanto das Emas e SIA/Guará): base de Ceilândia, Samambaia, Taguatinga e Águas Lindas
  --   atacadaobr61  = polo Norte DF (Asa Norte, CEP 70770-110)
  --   atacadaobr343 = validado no 1º teste, filial física ainda não identificada (só tem config no 002, sem loja aqui)
  -- Várias fachadas no mesmo seller recebem o MESMO preço (o do e-commerce daquele polo).
  ('atacadao',    'atacadaobr295', 'Atacadão Ceilândia',              'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0::float8, 0::float8),
      -- pista a conferir: BR-070 km 8, em frente ao Setor O (Tiendeo, marca não confirmada)
  ('atacadao',    'atacadaobr295', 'Atacadão Taguatinga/Águas Claras','PREENCHER', 'Taguatinga',            'DF', 'PREENCHER', 'PREENCHER', 0, 0),
      -- pista a conferir: QS 3, Rua 420, Lote 2, Areal (Jornal de Brasília)
  ('atacadao',    'atacadaobr295', 'Atacadão Águas Lindas',           'PREENCHER', 'Águas Lindas de Goiás', 'GO', 'PREENCHER', 'PREENCHER', 0, 0),
      -- nenhuma unidade encontrada na busca: confirmem se existe ou se compram em outra cidade
  ('atacadao',    'atacadaobr61',  'Atacadão Asa Norte',            'PREENCHER', 'Brasília',              'DF', '70770110',  'PREENCHER', 0, 0),
      -- fora da área do piloto; só entra no ranking de quem buscar com raio que alcance a Asa Norte

  -- Super Adega: o e-commerce Ibecom sai de um único CD/matriz para o DF (o X-IB-Store-Id não muda por filial/CEP),
  -- então todas as fachadas usam '67e4246870f36a70e0746d56' e recebem o mesmo preço do site.
  ('super-adega', '67e4246870f36a70e0746d56', 'Super Adega Ceilândia',           'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0, 0),
  ('super-adega', '67e4246870f36a70e0746d56', 'Super Adega Taguatinga Norte',    'PREENCHER', 'Taguatinga',            'DF', 'PREENCHER', 'PREENCHER', 0, 0),
      -- pista a conferir: QNL 2, Área Especial 3 (reportagem de 2022)
  ('super-adega', '67e4246870f36a70e0746d56', 'Super Adega Taguatinga Sul',      'PREENCHER', 'Taguatinga',            'DF', 'PREENCHER', 'PREENCHER', 0, 0),
  ('super-adega', '67e4246870f36a70e0746d56', 'Super Adega Águas Claras',        'PREENCHER', 'Águas Claras',          'DF', 'PREENCHER', 'PREENCHER', 0, 0),

  -- Regionais (preço manual / NFC-e)
  ('supercei',    'cei-01',    'Supercei Ceilândia Sul',          'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0, 0),
      -- pistas a conferir: EQNP 26/30 Bl C e EQNP 30/34 Bl G, Ceilândia Sul (Apontador)
  ('supercei',    'cei-02',    'Supercei Ceilândia Norte',        'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0, 0),
  ('primor',      'cei-01',    'Primor Ceilândia',                'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0, 0),
  ('sao-jorge',   'al-01',     'São Jorge Águas Lindas',          'PREENCHER', 'Águas Lindas de Goiás', 'GO', 'PREENCHER', 'PREENCHER', 0, 0)
), limpo as (
  select r.id as rede_id, v.id_externo, v.nome,
         nullif(v.endereco, 'PREENCHER') as endereco, v.cidade, v.uf,
         nullif(regexp_replace(v.cep,  '\D', '', 'g'), '') as cep,
         nullif(regexp_replace(v.cnpj, '\D', '', 'g'), '') as cnpj,
         v.lat, v.lng
    from v join redes r on r.slug = v.slug
   where v.lat <> 0 and v.lng <> 0
), atualizadas as (
  update lojas l
     set id_externo_loja = coalesce(nullif(x.id_externo, 'PREENCHER'), l.id_externo_loja),
         endereco = coalesce(x.endereco, l.endereco), cidade = x.cidade, uf = x.uf,
         cep = coalesce(x.cep, l.cep), cnpj = coalesce(x.cnpj, l.cnpj), lat = x.lat, lng = x.lng
    from limpo x
   where l.rede_id = x.rede_id and l.nome = x.nome
  returning l.nome
)
insert into lojas (rede_id, id_externo_loja, nome, endereco, cidade, uf, cep, cnpj, lat, lng)
select x.rede_id, x.id_externo, x.nome, x.endereco, x.cidade, x.uf, x.cep, x.cnpj, x.lat, x.lng
  from limpo x
 where not exists (select 1 from lojas l where l.rede_id = x.rede_id and l.nome = x.nome);
-- (o id_externo 'PREENCHER' entra como está e é trocado quando vocês preencherem e rodarem de novo)

-- Conferência: o que já está no ar
-- select r.nome as rede, l.nome, l.cnpj, l.lat, l.lng, l.id_externo_loja from lojas l join redes r on r.id = l.rede_id order by 1, 2;

-- Preço anotado na loja (qualquer rede; com EAN casa com o do site):
-- insert into precos_manuais (loja_id, gtin, nome, preco, anotado_por)
-- values ((select id from lojas where nome = 'Supercei Ceilândia Sul'), '7896006711117', 'Arroz Camil T1 5kg', 25.49, 'Ítalo');
-- Hortifrúti sem EAN: gtin null, nome + por_peso = true
-- insert into precos_manuais (loja_id, nome, preco, por_peso)
-- values ((select id from lojas where nome = 'Primor Ceilândia'), 'Tomate Italiano', 6.49, true);
