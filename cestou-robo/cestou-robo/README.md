# Cestou · Robô diário de preços

Coleta os preços dos sites das redes 3 vezes por dia (06h, 12h e 18h, horário de Brasília), grava no Supabase e mantém o histórico sozinho.

```
sql/001_schema.sql        tabelas, triggers de histórico, função de upsert, RLS
sql/002_seed_exemplo.sql  config de coleta (Atacadão por seller)
sql/003_cesta_quarentena_reportes.sql  cesta + preço por kg/l, quarentena, comparar lista, NFC-e/reportes
sql/004_seed_cesta.sql    146 itens iniciais da cesta (DIEESE + essenciais + hortifrúti)
src/diff-curl.ts          compara 2 "Copy as cURL" e mostra o seletor de loja
src/sugerir.ts            sugere produtos para cada item da cesta e mostra a cobertura
src/index.ts              agendador (node-cron 06h, 12h e 18h) ou execução única (--agora)
src/geocodificar.ts       coordenada das lojas sem lat/lng pelo OpenStreetMap (Nominatim)
src/coletor.ts            loop: lojas -> consultas (prateleiras) -> páginas, lote de 30 no banco, resumo
src/http.ts               pausa entre requisições, retry com backoff, para a rede em 401/403
src/normalizar.ts         GTIN (14 dígitos, dígito verificador), código CST- para hortifrúti
src/fontes/atacadao.ts    Atacadão: prateleiras oficiais na vitrine regional (preço da filial) + reconferir por sku
src/fontes/vtex.ts        outras redes VTEX (busca pública + região pelo CEP da loja); nenhuma rede usa hoje
src/fontes/jsonConfiguravel.ts  qualquer outro site: um "mapa" diz onde está cada campo
src/testar-mapa.ts        testa o mapeamento com um JSON salvo, sem internet e sem banco
```

## Instalar e rodar

1. No Supabase, abra o SQL Editor e rode, nesta ordem: `001_schema.sql`, `003_cesta_quarentena_reportes.sql`, `004_seed_cesta.sql`, `005_busca_ranking.sql`, `006_lojas_piloto.sql` (filiais), `002_seed_exemplo.sql` (config de coleta), `007_permissoes.sql`, `008_imagem_produto.sql` (imagem e categoria nos cards do app), `009_so_atacado.sql` (preço só de atacado fora do ranking unitário), `010_app_telas.sql` (telas do app: lojas perto, quedas, lista e relato), `011_departamentos.sql` (categoria = departamento), `012_nfce.sql` (leitura da NFC-e), `013_rede_cnpj_raiz.sql` (rede pela raiz do CNPJ e apelidos), `014_lojas_piloto_2.sql` (Assaí, Dia a Dia, Ultrabox e Tático, sem coordenada) , `015_nomes_busca.sql` (busca pelos nomes do produto em todas as redes), `016_coord_lojas_piloto_2.sql` (coordenadas das lojas do `014`, conferidas à mão) e `017_juntar_lojas_revisao.sql` (Primor Ceilândia e revisão de rede/loja nova da nota). Troque os PREENCHER antes.
2. `cp .env.example .env` e cole a connection string do Supabase (Session, porta 5432).
3. `npm install`
4. Teste uma vez: `npm run coletar`
5. Deixe agendado: `npm run dev` (ou `npm run build && npm start` em produção).

### Dois modos

- `npm run coletar`: **completa**. Percorre as 77 prateleiras do catálogo de supermercado em cada filial (Atacadão: 1 chamada por página de 50 produtos, já com o preço da filial).
- `npm run reconferir`: **só o preço** dos produtos que já estão no banco para aquela filial, com 1 chamada por produto. A completa traz o catálogo da filial com ~210 chamadas (~15 min no Taguatinga, ~7.000 produtos); o reconferir faria ~7.000 chamadas, então ficou só para uso manual e pontual (com `consultas`/poucos produtos).

O robô grava no banco a cada 30 itens (`LOTE` em `src/coletor.ts`). Se o processo morrer no meio, a próxima execução marca a coleta interrompida como `falhou`. O processo sai com código 1 se alguma filial terminar como `falhou` ou `bloqueado`.

### Agendado no GitHub Actions (`.github/workflows/coletar-precos.yml`)

| Brasília | UTC | Modo |
|---|---|---|
| 06h | 09:00 | completa |
| 12h | 15:00 | completa |
| 18h | 21:00 | completa |

- **Um job por filial (seller):** o job `alvos` roda `npm run -s listar-alvos` (config ativa + loja ativa no banco) e a `matrix` roda cada seller num job próprio, no máximo 2 ao mesmo tempo. Cada job da completa leva ~15 min (limite do job: 2 h). Filial nova cadastrada no `006`/`002` entra sozinha.
- Localmente: `ALVO=atacadaobr14 npm run coletar` coleta só esse seller. Sem `ALVO`, coleta todos, um por vez. Travas no banco: jobs de sellers diferentes rodam juntos; o mesmo seller nunca roda duas vezes; uma coleta de tudo não roda junto com nenhum job.
- Também dá para rodar manualmente: aba Actions → "Coletar preços" → Run workflow, escolhendo o modo e, se quiser, um seller só.
- O robô usa só o Repository secret `DATABASE_URL`. A chave `service_role` do Supabase não entra no workflow nem no `.env` do robô (só nos secrets da Edge Function `ler-nfce`, que o próprio Supabase injeta).
- O geocodificador não roda no workflow: só à mão, com `--teste` antes (veja "Coordenada das lojas").
- O GitHub pode atrasar execuções agendadas, às vezes em mais de 30 min, em horários de pico.
- Em repositório público, o GitHub desliga os agendamentos depois de 60 dias sem nenhum commit. Para religar, basta um push ou ativar o workflow de novo na aba Actions.

O node-cron (`npm run dev`) continua disponível para quem preferir um servidor sempre ligado. Nesse caso, use `CRON_HORARIO` no `.env` (padrão `0 6,12,18 * * *`, os mesmos horários do Actions).

## Como o upsert funciona

O robô manda lotes para `cestou_registrar_coleta(rede, lojas[], itens)`. Para cada item:

1. **Acha o produto:** primeiro pelo ID fixo da rede (`produtos_rede`), depois pelo GTIN, depois pelo código interno (`CST-ABACAXI-PEROLA`). Se não achar, cria o produto. Um produto criado sem GTIN fica com `revisar = true`.
2. **Grava o preço** em cada loja daquela região. Quando o preço muda, os triggers fazem três coisas:
   - copiam o valor antigo para `preco_anterior`;
   - inserem uma linha em `historico_precos`;
   - se o preço caiu, disparam `pg_notify('queda_preco', …)`.

   A view `v_quedas_24h` alimenta os alertas do sino.
3. **Separa as fontes:** o preço do site fica com `fonte='site'`, separado da NFC-e (`nfce`) e do painel do lojista (`lojista`). Assim uma fonte não sobrescreve a outra nem cria quedas falsas.

Produto que sumiu do site não é apagado. O `coletado_em` para de avançar, e o app mostra a idade do preço.

**Importante:** o leitor de NFC-e precisa usar a mesma `normalizarGtin` (14 dígitos). Sem isso, o café do site e o café da nota viram dois produtos.

## Mapear os JSON reais

Salve a resposta da aba Network (botão direito → Copy response) em `exemplos/`:

```
npx tsx src/testar-mapa.ts vtex exemplos/atacadao.json
npx tsx src/testar-mapa.ts json exemplos/super-adega.json exemplos/super-adega.mapa.json
```

Para a Super Adega, basta ajustar os caminhos em `super-adega.mapa.json`, por exemplo `"preco": "data.items[0].price"`, até a tabela sair certa. Depois copie o mapa para `coleta_config.config.mapa`.

## Loja/região certa (Super Adega e outras)

O site precisa saber de qual loja é o preço. Para descobrir onde essa informação viaja:

1. **Comparar duas requisições.** No DevTools, marque *Preserve log* e limpe os cookies do site. Escolha o CEP de uma loja A e faça uma busca. Na requisição dos produtos, use botão direito → **Copy as cURL (bash)**. Troque para o CEP de uma loja B, repita a busca e copie de novo. Salve os dois em `exemplos/` e rode `npm run diff-curl -- exemplos/a.curl.txt exemplos/b.curl.txt`. O que mudar é o seletor de loja (cookies em base64/JSON, como o `vtex_segment`, são abertos automaticamente). Pode ser:
   - um parâmetro (`storeId`, `branch`, `sc`, `regionId`, `seller`);
   - um header (`x-store-id`, `x-region`);
   - um cookie.
2. **Achar a chamada do CEP.** É a requisição disparada quando você digita o CEP. A resposta dela costuma listar as lojas e os IDs, e esses IDs são o `id_externo_loja`.
3. **Usar o CEP da própria loja.** Use o CEP do endereço da filial, não o do usuário. O endereço da própria loja sempre é atendido. Se o site tiver "Retirar na loja", escolher a unidade por ali também fixa a loja.
4. **Colocar na config:**
   - valor fixo: em `params`, `headers` ou `cookies`;
   - cookie de sessão que expira: em `preparo`, a mesma chamada do CEP. O robô refaz essa chamada a cada execução e reaproveita os cookies.
   - Na VTEX (Atacadão) isso já é automático: basta `cepLoja`, e o robô chama `/api/checkout/pub/regions` para obter o `regionId`.
5. **Validar.** Colete duas lojas e compare. Se os preços forem sempre idênticos, o site tem um preço único online e não preço por filial. Nesse caso, cadastre como `tipo='online'` e mostre no app como "preço do site".

Quando o site responde "não entregamos nesse CEP" e mesmo assim devolve produtos, normalmente o preço vem de uma loja padrão ou do centro de distribuição. Não use esse preço como se fosse de uma filial de Ceilândia antes de conferir com a gôndola ou com uma NFC-e.

### Seletor de loja que é token ou ID devolvido pelo site

Quando o `diff-curl` mostra um token (`authorization`, `x-session`) ou um ID que a chamada do CEP devolve, use `preparo` em passos com `extrair`. Cada valor extraído vira `{variavel}`, que pode ser usada em URLs, headers e corpo. `{loja}` (o `id_externo_loja`) e `{cep}` (o `cepLoja`) já existem. Exemplo genérico (os caminhos reais saem do JSON de vocês):

```json
"preparo": [
  { "url": "https://SITE/api/auth/anonimo", "metodo": "POST", "corpo": "{}",
    "headers": { "Content-Type": "application/json" },
    "extrair": { "token": "data.token" } },
  { "url": "https://SITE/api/lojas?cep={cep}",
    "headers": { "Authorization": "Bearer {token}" },
    "extrair": { "lojaId": "data[0].id" } }
],
"headers": { "Authorization": "Bearer {token}", "x-store-id": "{lojaId}" },
"urlBusca": "https://SITE/api/busca?q={consulta}&page={pagina}&size={tamanho}"
```

Para buscas por POST/GraphQL use `"metodoBusca": "POST"` e `"corpoBusca"`, por exemplo `{"query":"...","variables":{"q":"{consulta}","from":{offset},"size":{tamanho}}}`. Número sem aspas continua número.

## API do app (005): Busca, Ranking e Histórico

Ordem dos SQL: `001`, `003`, `004`, `005`, `006`, `002`, `007` (GRANTs para a API: sem ele, "permission denied"), `008` (imagem e categoria), `009` (preço só de atacado fora do ranking), `010` (RPCs das telas Início e Lista, relato de preço), `011` (categoria = departamento), `012` (leitura da NFC-e), `013` (rede pela raiz do CNPJ), `014` (lojas novas do piloto), `015` (busca pelos nomes nas redes), `016` (coordenadas das lojas do `014`) e `017` (revisão de rede/loja nova da nota). Do `010` em diante, todos podem rodar de novo; se rodar o `012` ou o `013` de novo, rode o `013` e o `017` depois (o `017` traz a versão nova de `cestou_registrar_nfce`). O app usa só a chave anon; as 3 RPCs principais:

```ts
const { data: produtos } = await supabase.rpc('cestou_buscar',   { p_q: 'arroz 5kg', p_lat, p_lng, p_raio_km: 10 });
const { data: filiais }  = await supabase.rpc('cestou_ranking',  { p_produto: id, p_lat, p_lng, p_raio_km: 10 });
const { data: pontos }   = await supabase.rpc('cestou_historico',{ p_produto: id, p_loja: lojaId, p_dias: 30 });
```

Campos de cada linha do ranking:

| Campo | Para que serve |
|---|---|
| `posicao`, `mais_barato` | Posição e selo verde |
| `diff_reais`, `diff_pct` | "+R$ 0,50 (+2,0%)" |
| `preco` | Preço normal (unitário) |
| `preco_ref`, `un_ref` | R$/kg, R$/L ou R$/un |
| `preco_atacado`, `qtd_min_atacado` | "R$ 6,99 lev. 6+" |
| `limite_maximo_unidades` | "Limite: 12 un." |
| `promo_ate` | Fim da promoção |
| `so_site` | Preço "só no site", sem selo e no fim da lista |
| `distancia_km`, `lat`, `lng` | Distância e botão Rota |
| `visto_em`, `horas_desde` | "Visto há Xh" |

Regras: promoção vencida sai do ranking; fardo/pack só aparece com `p_incluir_fardos`; nota, preço manual ou relato dos últimos 3 dias vence o preço do site. Filial sem `lat`/`lng` não aparece.

**Preço manual** (Supercei, Primor, São Jorge): inserir uma linha em `precos_manuais` (Table Editor ou importando CSV). O trigger acha ou cria o produto (pelo EAN, ou pelo nome no caso do hortifrúti) e grava com `fonte='manual'`. Exemplos em `006_lojas_piloto.sql`.

## Cesta, preço normalizado e comparação

- `cesta_itens` guarda o item genérico que o usuário põe na lista ("Arroz tipo 1 5 kg"), com quantidade de referência e `termo_busca`.
- `cesta_equivalencias` liga cada item aos produtos reais que valem como ele (status `pendente`, `aprovado` ou `rejeitado`).
- O robô extrai o conteúdo da embalagem do nome (`5kg`, `12x350ml`, `c/30`). Com isso, a view `v_cesta_loja` converte tudo para a referência: Tio João 1 kg a R$ 6,49 vira R$ 32,45 por 5 kg.
- O app chama `cestou_comparar_lista(itens jsonb)` via `supabase.rpc`. A função devolve, por loja, o total, os itens encontrados e os faltando. Lojas com a lista completa vêm primeiro.
- Prioridade entre fontes: nota, usuário ou lojista dos últimos 3 dias vence o site (o preço online costuma diferir da gôndola). Fora disso, vale o mais recente.

Fluxo: coleta, depois `npm run sugerir`, depois aprovar no Table Editor. A aprovação é feita uma vez por produto: na coleta seguinte o produto já está ligado pelo `id_externo_produto`.

## Quarentena

Uma variação acima de `limiteVariacao` (padrão 50%) não entra direto: vai para `precos_suspeitos`. O preço só é aceito se a coleta seguinte trouxer um valor no mesmo patamar (±10%). Isso pega preço por 100 g lido como por kg, kit lido como unidade e promoção relâmpago que já acabou. Olhem a tabela de vez em quando: suspeito que se repete todo dia indica mapa de campos errado.

## NFC-e e reportes dos usuários

- **Leitor** (`src/nfce.ts`, sem DOM, reaproveitável no app nativo): `lerNfceDetalhadaDF(html)` lê a página detalhada da SEFAZ-DF e `lerTextoNfce(texto)` lê a nota copiada. Ele pega o emitente, a data e os itens (EAN em 14 dígitos pela mesma `normalizarGtin`, KG = por peso, linhas repetidas somadas). Destinatário (CPF/nome) e Cobrança (pagamento) nunca são lidos. Exemplo real reduzido: `exemplos/nfce-df-completa.html` → `exemplos/nfce-df.nota.json`.
- **Acesso à SEFAZ-DF**: o QR Code leva a uma verificação Cloudflare Turnstile. O Cestou **não** resolve CAPTCHA no servidor: a pessoa passa pela verificação no celular, toca em "Visualizar NFC-e Detalhada" e compartilha o link (`NfceCompleta/<chave>?token=…`). Só esse link funciona fora do navegador dela, e por pouco tempo.
- **Edge Function `ler-nfce`** (`supabase/functions/ler-nfce`, núcleo em `ler.ts`): recebe `{ link }` ou `{ texto }`, busca a página uma vez (sem seguir redirecionamento), extrai os itens e descarta o HTML. Não grava nem registra em log o link, o HTML ou o texto. Publicar: `npx supabase functions deploy ler-nfce --remote=<ref> --use-api` (na raiz do pacote).
- `cestou_registrar_nfce(nota, verificada, dispositivo)` (`012`, só `service_role`): casa a loja pelo CNPJ (senão pela rede + CEP/cidade, e grava o CNPJ) e o produto pelo GTIN, pelo código da loja ou pelo nome parecido. Nota **verificada** (link da SEFAZ) grava preço `fonte='nfce'` com a data da emissão, se for mais nova que o preço atual, e cria loja (sem coordenada) e produto (`revisar=true`, departamento pelo NCM) quando faltam. **Texto colado** não muda preço: vira `reportes_preco` com origem `nfce_texto`, para conferência. Reenviar a mesma nota não duplica nada; nota com mais de 30 dias é recusada; até 30 notas por dia por aparelho.
- Etiqueta (OCR) e divergência: o app grava direto em `reportes_preco`, com RLS (cada usuário só insere e lê os próprios).
- `cestou_processar_reportes()`: roda no fim de cada coleta. A NFC-e entra direto (é documento fiscal). Etiqueta e divergência precisam de 2 usuários diferentes com o mesmo preço em 48 h.
- Item de nota sem GTIN (hortifrúti) fica pendente com a `descricao`, para casar à mão.

## Atacadão e Super Adega (mapeados com requisições reais em 09/12/2026)

### Atacadão: adaptador `faststore` ([src/fontes/atacadao.ts](src/fontes/atacadao.ts))

- **Loja** = `seller`, que vai no `id_externo_loja`. O robô monta o `channel` sozinho: `{"salesChannel":"1","seller":"<seller>","regionId":base64("SW#<seller>")}`.
- **Sellers do DF e Entorno** (10/12/2026, lista completa no `006`): 14 Taguatinga, 343 Taguatinga Pistão Sul, 295 Brasília SIA, 61 Asa Norte, 297 Gama, 350 Sobradinho e 232 Valparaíso (canal `2`). Cada filial tem preço e sortimento próprios.
- **Descoberta regional (10/12/2026)**: a coleta percorre as prateleiras do catálogo de supermercado (`PRATELEIRAS`: 77 caminhos de 2 ou 3 níveis como `/bebidas/cervejas` ou `/mercearia/graos/feijao`, agrupados em Grãos, Mercearia, Bebidas, Laticínios, Carnes e Frios, Hortifrúti, Limpeza, Higiene e Pet Shop; fora: automotivo, vestuário, papelaria e eletroportáteis) na vitrine do próprio site: GraphQL `ProductsQuery` com `selectedFacets` = `category-1/2(/3)` + o `channel` da filial. É o Intelligent Search que o site usa, já filtrado pelo seller e pelo canal: só vem o que a filial vende, com o preço dela (unitário e atacado), até 50 por chamada (`after` pagina). Em Valparaíso (canal 2) o arroz branco devolve só o que existe lá. O departamento sai do caminho do próprio produto (prateleira mais específica que o contém); o da prateleira só vale quando o produto vem sem caminho. Caminho de 2 níveis traz todas as subcategorias (conferido em 10/12/2026); descartáveis ficam em `/descartaveis-e-embalagens/...`; ovos e hortifrúti fresco só aparecem em filiais que vendem no site (SIA sim, Taguatinga não).
- **Não usar**: o caminho direto `/api/io/_v/api/intelligent-search/...` (429 na 1ª chamada) e a busca pública legada (devolve o seller `1` com preço R$ 0 e os mais vendidos do Brasil, não os da filial).
- **Departamento**: o da prateleira vai para `produtos.categoria`; no reconferir, vem da prateleira do breadcrumb do produto (fora da lista: não mexe).
- **Reconferir**: `BrowserProductQuery`, 1 chamada por produto, pelo sku.
- **Atacado**: `offers.offers[]` traz uma oferta com `minQuantity: 1` (unitário) e outra com `minQuantity > 1` (atacado). `precoExclusivoEcom` vira `so_site`.
- **EAN**: o `gtin` do GraphQL é código interno (ex.: `54352907`), nunca é gravado como EAN. O EAN oficial só vem escrito na `description` da `BrowserProductQuery` (`EAN: 5601216120152`); sem ele, o produto entra com código `CST-...` pelo nome. O casamento entre coletas é pelo sku da rede (`produtos_rede`), então produto já cadastrado mantém o EAN que tinha. Na mesma coleta, o mesmo produto em duas prateleiras entra uma vez (sku e, se houver, EAN).
- **Ritmo**: com cerca de 10 chamadas em poucos minutos, o Atacadão respondeu **429**. O robô espera 4 s (+ até 40% aleatório) entre chamadas; em 429 respeita o `Retry-After` ou espera 2, 4 e 8 s antes de desistir da página.
- **Loja física sem e-commerce**: o Atacadão Recanto das Emas (storeId 320) está no `006` como `loja320`, sem `coleta_config`: aparece no mapa e na lista de lojas (distância, rota, NFC-e e relato), fora da matriz do Actions.
- **Headers**: nenhum especial (testado sem `Origin`/`Referer`).

### Super Adega: Ibecom v5 (adaptador `json` + mapa)

- A API **exige o header `X-IB-Store-Id`** (sem ele: `422 missing header X-IB-Store-Id`). É o seletor de filial, vai no `id_externo_loja` e entra como `"headers": {"X-IB-Store-Id": "{loja}"}`. `Origin`/`Referer` não foram pedidos.
- `67e4246870f36a70e0746d56` = ID único do e-commerce Ibecom no DF (CD/matriz; não muda por filial/CEP). Todas as fachadas do `sql/006` usam esse ID e recebem o mesmo preço.
- Mapa em [exemplos/super-adega.mapa.json](exemplos/super-adega.mapa.json): validado com resposta real em 09/12/2026, 20 de 20 itens lidos (`npx tsx src/testar-mapa.ts json exemplos/super-adega.json exemplos/super-adega.mapa.json`).
- **Sem EAN**: a Ibecom não devolve `ean`/`gtin`, nem no detalhe. Os produtos entram com código `CST-...` (nome normalizado + medida). O vínculo com o EAN virá pela NFC-e da Super Adega.
- **BLOQUEIO (09/12/2026)**: o Cloudflare da `api.ibecom.com.br` devolve **403 "Sorry, you have been blocked"** para o cliente HTTP do Node (`fetch`/undici), mesmo com headers idênticos aos que funcionam via `curl`. Ou seja, o bloqueio é pela assinatura do cliente, não pelo header. O robô **não** tenta contornar isso (não imita navegador). Caminhos legítimos: pedir à Super Adega/Ibecom liberação do robô (ou um feed de preços), ou tratar a Super Adega como rede manual/NFC-e até lá.
- **Hoje (10/12/2026)**: a Super Adega é rede manual. As 6 unidades do DF (Taguatinga Norte, Águas Claras, SIA, Guará II, Lago Sul e Jardim Botânico, do OpenStreetMap) estão no `006` sem config de coleta; os preços chegam pela NFC-e e pelos relatos de gôndola. O adaptador `json` e o mapa acima ficam prontos para o dia em que a Ibecom liberar o robô.

### Testar uma filial sem banco

```
npm run testar-fonte -- atacadao atacadaobr343 /mercearia/graos/feijao /limpeza/limpeza-de-cozinha/detergente
DEBUG_FONTE=1 npm run testar-fonte -- atacadao atacadaobr14     # as 77 prateleiras, 1ª página de cada
CANAL=2 npm run testar-fonte -- atacadao atacadaobr232 /mercearia/graos/arroz-branco   # Valparaíso (canal 2)
npm run testar-fonte -- super-adega <X-IB-Store-Id> 6824c4a687820670c37dc721
```

## Cuidados

- Leiam os Termos de Uso e o `robots.txt` de cada site antes de ligar a coleta, e prefiram pedir autorização à rede.
- Mantenham o ritmo baixo: 4 s entre requisições no Atacadão (mais um acréscimo aleatório de até 40%), 3 coletas por dia. O robô se identifica no User-Agent e para a rede inteira em 401/403. Não contornem captcha, Cloudflare ou login.

## Coordenada das lojas (`npm run geocodificar`)

Loja cadastrada sem lat/lng (uma criada por NFC-e, por exemplo) não aparece no mapa nem no ranking até ganhar coordenada.

- O jeito preferido é à mão: o ponto no Google Maps (botão direito no mercado → copiar coordenadas), conferido, gravado numa migração com `coord_origem = 'manual'`, como o `016` fez com as 9 lojas do `014`.
- O geocodificador roda só à mão, nunca no workflow. `npm run geocodificar -- --teste` mostra o que acharia, sem gravar; `npm run geocodificar` grava.
- Consulta o Nominatim (OpenStreetMap): 1 chamada a cada 1,1 s ou mais, User-Agent com contato (`USER_AGENT`), e para em 403/429.
- Tenta o endereço completo (`coord_origem = 'geocoder'`); se não achar, só o CEP (`'geocoder-cep'`: o app mostra "localização aproximada" perto do botão Rota).
- Só aceita ponto dentro do DF e Entorno (lat -16,6 a -15,2; lng -48,6 a -47,0).
- Trava: recusa o centro de uma área (rua, quadra, bairro, CEP; só vale estabelecimento, prédio ou número de casa) e ponto a menos de 50 m de outra loja já cadastrada. Recusada, a loja fica sem coordenada e sai no fim como "precisa de coordenada manual".
- Com a trava, o CEP quase nunca passa (o Nominatim devolve a área do CEP); `'geocoder-cep'` fica para o caso raro em que o resultado pelo CEP é um estabelecimento.
- Ponto errado: corrija `lat`/`lng` à mão e ponha `coord_origem = 'manual'`. As do `006` já são `manual`.

## Revisão de rede e loja nova da nota (`017`)

No SQL Editor: `select * from v_revisao order by desde desc;`. Cada linha diz o que fazer (coluna `como_resolver`):

- **rede nova da nota**: rede criada por uma nota (`redes.revisar = true`). Aparece no app com o nome fantasia da nota (sem ele, a razão social sem números nem LTDA). Se for uma rede que já existe com outro nome: `select cestou_juntar_rede(<id da rede nova>, <id da rede certa>);` (lojas, produtos, raiz do CNPJ vão junto; o nome fantasia e a razão social viram apelidos). Se for rede nova mesmo: `update redes set nome = '...', revisar = false where id = ...;`.
- **loja sem coordenada**: ponha o ponto do Google Maps (`update lojas set lat = ..., lng = ..., coord_origem = 'manual' where id = ...;`). Se for a mesma loja de outra já cadastrada: `select cestou_juntar_loja(<id da repetida>, <id da certa>);` (preços, histórico, notas e relatos vão junto; preço do mesmo produto e fonte nas duas: fica o mais recente).
- **nota com loja a confirmar**: a nota veio de um CNPJ novo e já existe loja sem CNPJ no mesmo CEP, na mesma quadra (QNM 33, QNN 30...) ou a menos de 150 m; a loja não foi criada e os preços esperam. `select cestou_confirmar_nfce('<chave>');` aceita a loja sugerida (grava o CNPJ nela e os preços entram); `select cestou_confirmar_nfce('<chave>', <id da loja>);` usa outra.

A nota de hoje não traz coordenada: o critério de 150 m só vale quando ela trouxer. Na prática, o que pega é o mesmo CEP e a mesma quadra, então mantenha CEP e endereço das lojas certos.

## Rede pela raiz do CNPJ (NFC-e)

Os 8 primeiros dígitos do CNPJ são a empresa: toda filial do Assaí é `06057223…`, e a nota vem como "SENDAS DISTRIBUIDORA S/A". A `cestou_registrar_nfce` (`013`) acha a loja pelo CNPJ. Se não achar, acha a rede:

1. pela raiz (`rede_cnpj_raiz`, só o banco lê);
2. pelo nome fantasia ou razão social, comparado com o nome ou um apelido da rede (`redes.apelidos`). O nome mais longo vence: "ATACADAO DIA A DIA" é o Dia a Dia, não o Atacadão. Achando pelo nome numa nota verificada, a raiz fica gravada (`origem = 'nfce'`).

Rede nova: cadastre com apelidos no SQL, e a raiz se souber. Sem isso, a primeira nota cria uma rede com o nome da razão social.

## Descobrir as filiais (sellers) do Atacadão

`npm run descobrir-sellers` consulta `/api/checkout/pub/regions` e `/api/checkout/pub/pickup-points` para 12 regiões do DF e Entorno
(uma chamada a cada ~8 s, sem repetir) e lista cada seller com endereço e coordenadas. As respostas ficam em `exemplos/sellers-cache.json`
(fora do Git): rodar de novo continua de onde parou.

Se o site devolver 429 (o checkout limita robôs), abra no navegador, por exemplo,
`https://www.atacadao.com.br/api/checkout/pub/pickup-points?geoCoordinates=-48.05;-15.83`, salve a página como `.json` e rode
`npm run descobrir-sellers -- --importar caminho/do/arquivo.json` (não chama o site).
