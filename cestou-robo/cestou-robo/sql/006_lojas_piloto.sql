-- =====================================================================
-- Cestou · 006: filiais reais do piloto (fonte única do cadastro de lojas)
-- Atacadão no DF e Entorno (todas as filiais) · regionais de Ceilândia/Taguatinga/Águas Lindas
--
-- COMO PREENCHER (por filial):
--   endereco / cep : fachada ou Google Maps
--   cnpj           : está no cupom fiscal da própria filial (14 dígitos, só números)
--   lat / lng      : Google Maps > clique direito na loja > clicar nas coordenadas (copia "-15.8xx, -48.1xx")
--   id_externo     : Atacadão = seller da filial (ex.: 'atacadaobr343', está no "channel" das chamadas /api/graphql);
--                    redes sem coleta pelo site (Super Adega, regionais) = qualquer código único (ex.: 'cei-01')
--
-- Linha com lat = 0 NÃO é gravada (filial sem coordenada não aparece no ranking).
-- Pode rodar de novo quantas vezes quiser: insere o que falta e atualiza o resto pelo nome.
-- As "pistas" nos comentários vieram de busca na web e NÃO foram conferidas.
-- =====================================================================

insert into redes (slug, nome, plataforma, site) values
  ('atacadao',    'Atacadão',    'faststore', 'https://www.atacadao.com.br'),
  ('super-adega', 'Super Adega', 'manual',    'https://www.atacadistasuperadega.com.br'),
  ('supercei',    'Supercei',    'manual', null),
  ('primor',      'Primor',      'manual', null),
  ('sao-jorge',   'São Jorge',   'manual', null)
on conflict (slug) do update set plataforma = excluded.plataforma, site = coalesce(excluded.site, redes.site);

-- Correções de cadastros antigos (rodam antes da lista; mantêm o id da loja, sem duplicar):
--   o seller 295 é o Atacadão Brasília SIA (estava como "Taguatinga/Águas Claras");
--   o 232 é o de Valparaíso (BR-040). O "Atacadão" de Águas Lindas no OpenStreetMap é "Atacadão Dia a Dia", OUTRA rede,
--   e o pickup-points do Atacadão não mostra filial em Águas Lindas: a loja antiga vira a de Valparaíso (a lista abaixo põe a coordenada e reativa).
update lojas set nome = 'Atacadão Brasília SIA'
 where nome = 'Atacadão Taguatinga/Águas Claras' and id_externo_loja = 'atacadaobr295'
   and rede_id = (select id from redes where slug = 'atacadao');
update lojas set nome = 'Atacadão Valparaíso', endereco = 'Rodovia BR-040', cidade = 'Valparaíso de Goiás', uf = 'GO',
       cep = '72872330', lat = null, lng = null, ativa = false
 where nome = 'Atacadão Águas Lindas' and id_externo_loja = 'atacadaobr232'
   and rede_id = (select id from redes where slug = 'atacadao');

with v(slug, id_externo, nome, endereco, cidade, uf, cep, cnpj, lat, lng) as (values
  -- Atacadão (Carrefour). Atenção: "Atacadão Dia a Dia" é OUTRA rede (é o de Ceilândia QNN 9 e o de Águas Lindas).
  -- Cada filial tem o PRÓPRIO seller, com preço e sortimento próprios.
  -- Fonte (10/12/2026): /api/checkout/pub/regions (seller por CEP) e /pickup-points (endereço e coordenadas),
  -- salvos pelo navegador em lugaresJson/, e conferidos na BrowserProductQuery (o seller devolve preço).
  --   atacadaobr8 aparece no pickup-points da Taguatinga, mas NÃO devolve preço: o seller que vende é o 14.
  --   Recanto das Emas: loja física SEM e-commerce (storeId 320; o regions do CEP 72600-000 não tem seller).
--   Entra no mapa, na lista de lojas e para NFC-e/relato de gôndola; sem coleta_config (fora da matriz do Actions).
  ('atacadao', 'atacadaobr14',  'Atacadão Taguatinga',            'QNL 01, Setor L Norte, Área Especial 03', 'Taguatinga', 'DF', '72105508', 'PREENCHER', -15.8290503::float8, -48.0869397::float8),
  ('atacadao', 'atacadaobr343', 'Atacadão Taguatinga Pistão Sul', 'QS 3, Rua 420, Lote 2, Areal (Águas Claras)', 'Brasília', 'DF', '71953100', 'PREENCHER', -15.8683294, -48.0196546),
  ('atacadao', 'atacadaobr295', 'Atacadão Brasília SIA',          'SIA Trecho 14 (Guará)', 'Brasília', 'DF', '71200100', 'PREENCHER', -15.7913353, -47.9440887),
  ('atacadao', 'atacadaobr61',  'Atacadão Asa Norte',             'Setor Terminal Norte, Conjunto H, SHCN', 'Brasília', 'DF', '70770100', 'PREENCHER', -15.7359, -47.9077),
  ('atacadao', 'atacadaobr297', 'Atacadão Gama',                  'Área Especial de Indústria 1, Setor Leste', 'Gama', 'DF', '72444210', 'PREENCHER', -15.9982028, -48.0517263),
  ('atacadao', 'atacadaobr350', 'Atacadão Sobradinho',            'Área Especial para Indústria 10, BR-020', 'Sobradinho', 'DF', '73020680', 'PREENCHER', -15.6517, -47.7852),
      -- coordenada conferida pelo Renato (10/12/2026); a do pickup-points (-15.45496, -47.61520) caía ~25 km a nordeste
  ('atacadao', 'atacadaobr232', 'Atacadão Valparaíso',            'Rodovia BR 040, S/N, Lote Área 02, Loteamento Pacaembu', 'Valparaíso de Goiás', 'GO', '72872330', 'PREENCHER', -16.09361, -47.98355),
      -- endereço, CEP e coordenada do JSON oficial da loja (storeId 900). Canal de venda "2" (ver 002)
  ('atacadao', 'loja320',       'Atacadão Recanto das Emas',      'St. Hospitalar, Lote 54 (ao lado do Corpo de Bombeiros)', 'Recanto das Emas', 'DF', '72600500', 'PREENCHER', -15.9015, -48.0776),
      -- storeId 320, sem e-commerce: id_externo "loja320" (não é seller, nenhuma coleta_config usa)

  -- Super Adega (Atacadista Super Adega): sem coleta pelo site (o Cloudflare da Ibecom recusa robôs, ver README).
  -- Preços chegam pela NFC-e e pelos relatos de gôndola. Unidades do OpenStreetMap, confirmadas pelo Renato (10/12/2026);
  -- CEP pela coordenada (Nominatim), exceto o do SIA (corrigido à mão). O CNPJ de cada uma vem da primeira nota lida.
  ('super-adega', 'sa-taguatinga-norte', 'Super Adega Taguatinga Norte', 'Via Centro-Norte, Setor de Indústria', 'Taguatinga', 'DF', '72155505', 'PREENCHER', -15.83401, -48.07347),
  ('super-adega', 'sa-aguas-claras',     'Super Adega Águas Claras',     'Estrada Parque Núcleo Bandeirante (EPNB), Arniqueira', 'Águas Claras', 'DF', '71977360', 'PREENCHER', -15.87425, -48.03052),
  ('super-adega', 'sa-sia',              'Super Adega SIA',              'SIA Trecho 12, Lote 5', 'Brasília', 'DF', '71200110', 'PREENCHER', -15.79356, -47.94765),
  ('super-adega', 'sa-guara',            'Super Adega Guará II',         'Rua 21, Guará II', 'Guará', 'DF', '71070515', 'PREENCHER', -15.84796, -47.97579),
  ('super-adega', 'sa-lago-sul',         'Super Adega Lago Sul',         'Estrada Parque Contorno (DF-001)', 'Lago Sul', 'DF', '71680349', 'PREENCHER', -15.85088, -47.81780),
  ('super-adega', 'sa-jardim-botanico',  'Super Adega Jardim Botânico',  'Avenida Bela Vista', 'Jardim Botânico', 'DF', '71681730', 'PREENCHER', -15.88934, -47.79749),

  -- Regionais (preço manual / NFC-e)
  ('supercei',    'cei-01',    'Supercei Ceilândia Sul',          'EQNP 26/30, P Sul', 'Ceilândia', 'DF', 'PREENCHER', 'PREENCHER', -15.84584, -48.12194),
      -- coordenada: OpenStreetMap node/6465365938 (bate com a pista EQNP 26/30 do Apontador)
  ('supercei',    'cei-02',    'Supercei Ceilândia Norte',        'PREENCHER', 'Ceilândia',             'DF', 'PREENCHER', 'PREENCHER', 0, 0),
  ('primor',      'cei-01',    'Primor Ceilândia',                'QNL 16, Via LN 31 (Setor L Norte)', 'Ceilândia', 'DF', 'PREENCHER', 'PREENCHER', -15.83208, -48.08971),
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
         cep = coalesce(x.cep, l.cep), cnpj = coalesce(x.cnpj, l.cnpj), lat = x.lat, lng = x.lng, ativa = true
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
