-- =====================================================================
-- Exemplo de cadastro. Troque os PREENCHER pelos valores que vocês
-- descobrirem na aba Network (veja README, seção "Loja/região certa").
-- =====================================================================

-- Redes: cadastradas no 006 (rode o 006 antes deste arquivo).

-- Lojas físicas: ficam em 006_lojas_piloto.sql (fonte única do cadastro).
-- O id_externo_loja abaixo precisa ser o mesmo das filiais do 006.

-- Configuração de coleta -------------------------------------------------
-- Uma linha por filial (id_externo_loja igual ao do 006). Copiem o bloco para cada filial.

-- Atacadão (adaptador 'faststore'): id_externo_loja = seller da filial.
-- Descoberta: "consultas" vazio = as 77 prateleiras do catálogo de supermercado (PRATELEIRAS em src/fontes/atacadao.ts),
-- pela vitrine regional do site (Intelligent Search já filtrado pelo seller e pelo canal da filial).
-- Ritmo: o Atacadão devolve 429 com poucas chamadas seguidas -> 4 s entre requisições (e espera maior a cada 429).
-- Custo: 1 chamada por página de 50 produtos. Taguatinga (~7.000 produtos): ~210 chamadas, ~15 min.
-- maxPaginas 30 = até 1.500 produtos por prateleira (a maior, cabelo, tem ~500).
-- Para testar uma prateleira só: "consultas": ["/mercearia/graos/feijao"].
-- Sellers do DF e Entorno (um por filial, preços diferentes; conferidos em 10/12/2026, ver 006):
--   14 Taguatinga · 343 Taguatinga Pistão Sul · 295 Brasília SIA · 61 Asa Norte · 297 Gama · 350 Sobradinho · 232 Valparaíso
-- salesChannel: as filiais do DF usam o canal "1"; Valparaíso (GO) usa o canal "2", com sortimento próprio
-- (no canal 1 o 232 responde "Missing slug or id" para tudo; no 2, Arroz Butuí 5kg sku 13715 = R$ 21,99, conferido em 10/12/2026).
-- Uma config sem loja ativa no 006 não é coletada. Loja física sem e-commerce (Recanto das Emas) não tem config aqui.
-- Rodem um seller por vez (o coletor e o workflow já fazem isso): dois em paralelo dobram o risco de 429.
insert into coleta_config (rede_id, id_externo_loja, config)
select r.id, s.seller, jsonb_build_object('salesChannel', s.canal) || '{
  "baseUrl": "https://www.atacadao.com.br",
  "intervaloMs": 4000,
  "maxPaginas": 30,
  "limiteVariacao": 0.5,
  "consultas": []
}'::jsonb
  from redes r cross join (values ('atacadaobr14', '1'), ('atacadaobr343', '1'), ('atacadaobr295', '1'), ('atacadaobr61', '1'),
                                   ('atacadaobr297', '1'), ('atacadaobr350', '1'), ('atacadaobr232', '2')) s(seller, canal)
 where r.slug = 'atacadao'
on conflict (rede_id, id_externo_loja) do update set config = excluded.config, ativa = true;

-- Super Adega: sem coleta pelo site (o Cloudflare da Ibecom recusa o robô, ver README); preços pela NFC-e.
-- Remove a config antiga, que estava desativada.
delete from coleta_config
 where rede_id = (select id from redes where slug = 'super-adega') and id_externo_loja = '67e4246870f36a70e0746d56';
