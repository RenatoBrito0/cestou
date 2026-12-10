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

-- Super Adega (Ibecom v5, adaptador 'json'): a API EXIGE o header X-IB-Store-Id (= id_externo_loja).
-- "consultas" = IDs de departamento (o que vem depois de /departments/ na URL).
-- 67e4246870f36a70e0746d56 = ID único do e-commerce Ibecom no DF (CD/matriz): vale para todas as fachadas do 006.
-- ATENÇÃO: o Cloudflare da Ibecom bloqueia o cliente HTTP do robô (403), ver README.
-- Por isso a config entra DESATIVADA (ativa = false): o robô não fica batendo num site que recusa robôs.
-- Se a Super Adega/Ibecom liberar: update coleta_config set ativa = true where id_externo_loja = '67e4246870f36a70e0746d56';
insert into coleta_config (rede_id, id_externo_loja, ativa, config)
select id, '67e4246870f36a70e0746d56', false, '{
  "baseUrl": "https://api.ibecom.com.br",
  "urlBusca": "https://api.ibecom.com.br/api_ecommerce/v5/recommendations/departments/{consulta}?N={tamanho}",
  "headers": { "X-IB-Store-Id": "{loja}" },
  "tamanhoPagina": 20,
  "maxPaginas": 1,
  "intervaloMs": 3000,
  "consultas": ["6824c4a687820670c37dc721"],
  "mapa": {
    "lista": "data",
    "id": "id",
    "nome": "name",
    "preco": "min_price_valid",
    "precoLista": "price_config.price",
    "marca": "brand",
    "limite": "stock.max_purchase_quantity",
    "disponivel": "stock.has_available_stock",
    "promoAte": "price_config.price_discount.end_date",
    "soSite": "price_config.price_discount.exclusive_for_ecommerce",
    "url": "slug"
  }
}'::jsonb from redes where slug = 'super-adega'
on conflict (rede_id, id_externo_loja) do update set config = excluded.config, ativa = excluded.ativa;
