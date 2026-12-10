# Cestou · Robô diário de preços

Coleta os preços dos sites das redes todo dia às 06:00 (horário de Brasília), grava no Supabase e mantém o histórico sozinho.

```
sql/001_schema.sql        tabelas, triggers de histórico, função de upsert, RLS
sql/002_seed_exemplo.sql  cadastro de exemplo (Atacadão VTEX + Super Adega), com PREENCHER
src/index.ts              agendador (node-cron 06:00) ou execução única (--agora)
src/coletor.ts            loop: lojas -> consultas -> páginas de 20, lote de 200 no banco, resumo
src/http.ts               pausa entre requisições, retry com backoff, para a rede em 401/403
src/normalizar.ts         GTIN (14 dígitos, dígito verificador), código CST- para hortifrúti
src/fontes/vtex.ts        Atacadão/Carrefour (busca pública VTEX + região pelo CEP da loja)
src/fontes/jsonConfiguravel.ts  qualquer outro site: um "mapa" diz onde está cada campo
src/testar-mapa.ts        testa o mapeamento com um JSON salvo, sem internet e sem banco
```

## Instalar e rodar

1. No Supabase, abra o SQL Editor e rode `sql/001_schema.sql`, depois `sql/002_seed_exemplo.sql` com os PREENCHER trocados.
2. `cp .env.example .env` e cole a connection string do Supabase (Session, porta 5432).
3. `npm install`
4. Teste uma vez: `npm run coletar`
5. Deixe agendado: `npm run dev` (ou `npm run build && npm start` em produção).

O node-cron precisa de um processo sempre ligado (Railway, Render, Fly, VPS). Se preferir não manter servidor, rode `npm run coletar` por um agendador externo, por exemplo um workflow do GitHub Actions com `cron: '0 9 * * *'` (09:00 UTC = 06:00 em Brasília).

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

1. **Comparar duas requisições.** No DevTools, marque *Preserve log* e limpe os cookies do site. Escolha o CEP de uma loja A e faça uma busca. Na requisição dos produtos, use botão direito → **Copy as cURL**. Troque para o CEP de uma loja B, repita a busca e copie de novo. Compare os dois cURL: o que mudar é o seletor de loja. Pode ser:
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

## Cuidados

- Leiam os Termos de Uso e o `robots.txt` de cada site antes de ligar a coleta, e prefiram pedir autorização à rede.
- Mantenham o ritmo baixo: 2,5 a 3 s entre requisições, uma vez por dia. O robô se identifica no User-Agent e para a rede inteira em 401/403. Não contornem captcha, Cloudflare ou login.
