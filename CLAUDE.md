# Cestou

## Regra fixa de idioma

- Responda **sempre em português do Brasil (pt-BR)**: respostas, explicações, comentários de código, mensagens de commit, textos de interface e documentação.
- Nomes de variáveis e funções seguem o padrão já usado no código (em português, ex.: `coletarPagina`, `cestou_ranking`).

## Estrutura

- `cestou-robo/cestou-robo/`: robô de coleta (Node/TypeScript) e SQL do Supabase (`sql/001` a `016`; ordem de execução: 001, 003, 004, 005, 006, 002, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016). O `007` dá os GRANTs: projetos novos do Supabase não liberam as tabelas para a API sozinhos. O `008` cria `produtos.imagem_url` e faz `cestou_buscar` devolver imagem e categoria (rode antes de publicar o app). O `009` cria `precos.so_atacado` e tira esses preços de `v_preco_vigente` (se rodar o `005` de novo, rode o `009` depois). O `010` traz as RPCs das telas do app (lojas perto, ofertas da loja, quedas, busca por departamento, comparar cesta) e a fila anônima de relato de preço (com limite por aparelho; relato anônimo nunca muda preço sozinho). O `011` converte as categorias antigas em departamentos (Grãos, Mercearia, Bebidas, Laticínios, Carnes e Frios, Hortifrúti, Limpeza, Higiene, Pet Shop). O `012` é a leitura da NFC-e: `nfce_recebidas` (sem link nem HTML), `cestou_registrar_nfce(nota, verificada, dispositivo)` só para `service_role` e departamento pelo NCM. O `013` (rode depois do `012` sempre que rodar o `012` de novo) acha a rede da nota pela raiz do CNPJ (`rede_cnpj_raiz`) e por `redes.apelidos` (Assaí, Dia a Dia, Ultrabox, Tático). O `014` cadastra as lojas novas do piloto sem coordenada e cria `lojas.coord_origem` (`manual`, `geocoder`, `geocoder-cep`); o `016` põe as coordenadas delas à mão (Google Maps, conferidas, `manual`, nunca sobrescreve `manual`). `npm run geocodificar` (Nominatim) roda só à mão, com `--teste` antes, fora do workflow; recusa centro de quadra/rua/bairro/CEP e ponto a menos de 50 m de outra loja. O `015` cria `produtos.nomes_extra` (outros nomes nas redes, entram em `nome_busca`) e troca nome de nota pelo nome do site.
- Leitura da NFC-e: o leitor fica isolado em `src/nfce.ts` (sem DOM; ignora Destinatário e Cobrança). A Edge Function `supabase/functions/ler-nfce` recebe o link da página detalhada da SEFAZ-DF com token (a pessoa passa pela verificação no celular; o servidor nunca resolve CAPTCHA) ou o texto da nota. Ela nunca grava nem registra em log o link ou o HTML. Nota verificada pelo link grava preço `fonte='nfce'` (e cria loja/produto se preciso); texto colado vira `reportes_preco` `nfce_texto` para conferência. GO: aguardando nota de exemplo.
- Coleta do Atacadão: pelas 77 prateleiras oficiais do catálogo de supermercado (`PRATELEIRAS` em `src/fontes/atacadao.ts`, caminhos de 2 ou 3 níveis; fora: automotivo, vestuário, papelaria e eletroportáteis), na vitrine regional do site (GraphQL `ProductsQuery` com o channel da filial = Intelligent Search filtrado por seller e canal). O departamento vai para `produtos.categoria` (pela prateleira mais específica que contém o caminho do produto). Loja física sem e-commerce (Atacadão Recanto das Emas, `loja320`) fica só no `006`, sem `coleta_config`.
- `cestou-app/`: Web App (PWA) com 4 abas fixas (Início, Buscar, Lista, Escanear) + Ranking por filial + Histórico. Estático, sem build. Fala com o Supabase pelas RPCs `cestou_buscar`, `cestou_ranking`, `cestou_historico` e as do `010` (`cestou_lojas_perto`, `cestou_loja_precos`, `cestou_quedas`, `cestou_buscar_departamento`, `cestou_comparar_cesta`, `cestou_reportar_preco`), a Edge Function `ler-nfce` e lê as tabelas públicas `produtos` e `lojas` (pinos do mapa). Mapa: Leaflet + OpenStreetMap via CDN.
- `cestou.html` / `Cestou v2.html`: protótipo navegável com dados fictícios (referência visual).
- `Cestou-contexto.md`: regras de produto e identidade visual.

## Regras de ranking aprovadas

1. Preço exclusivo de e-commerce (`so_site`) vai para o fim, sem selo "Mais barato" e sem diferença em R$.
2. Promoção vencida (`promo_ate` no passado) sai do ranking até a próxima coleta.
3. Preço manual, de nota fiscal ou de relato dos últimos 3 dias vence o preço do site.
4. O ranking ordena pelo preço normal (unitário). O preço de atacado aparece só no card. Preço que só existe a partir de N unidades (sem unitário na filial, ex.: Valparaíso) fica fora da busca e do ranking (`precos.so_atacado`).

## Escopo do MVP (aprovado)

Abrir → CEP ou GPS → raio (5/10/20/30 km) → buscar produto → ranking por filial (preço, R$/kg ou R$/L, +R$ em relação ao 1º, distância, "visto há Xh", botão Rota) + histórico.
Fora do MVP por enquanto: login, lista por foto, painel do lojista, alertas. A leitura da NFC-e do DF já está no ar (tela Escanear: QR Code, "Compartilhar" do Android ou nota colada).
