# Cestou · Web App (PWA)

Abas fixas: Início (busca, atalhos, quedas reais e mercados perto), Buscar (ranking por filial e histórico), Lista (compara a cesta inteira por mercado) e Escanear (NFC-e por câmera ou link colado). Local padrão: Ceilândia Sul, DF, 10 km.
É estático (HTML + CSS + JS, sem build). Os dados vêm do Supabase por RPCs (`cestou_buscar`, `cestou_ranking`, `cestou_historico` e as do SQL `010`) e pela leitura das tabelas públicas `produtos` e `lojas` (o mapa usa só lojas ativas com coordenada).

```
index.html            casca do app (cabeçalho verde, busca, área das telas)
css/app.css           identidade do protótipo (tema claro, #059669)
js/app.js             telas e rotas (#/inicio, #/busca, #/produto/<id>, #/historico/<produto>/<loja>, #/loja/<id>, #/lista, #/escanear, #/local)
js/lista.js           lista de compras no aparelho e comparação da cesta por mercado
js/atalhos.js         atalhos do Início, itens rápidos da lista e locais prontos
js/qr.js              leitor de QR da NFC-e (BarcodeDetector + câmera)
js/api.js             chamadas REST ao Supabase (sem SDK)
js/local.js           CEP (ViaCEP + BrasilAPI/OpenStreetMap, conferidos pelo bairro) e GPS, salvos só no aparelho
js/mapa.js            mapa da tela de local (Leaflet + OpenStreetMap): ponto, círculo do raio e pinos das lojas
js/format.js          preço, R$/kg, "+R$ (+%)", "visto há", atacado, média do histórico
js/grafico.js         gráfico de degraus em SVG
js/config.js          URL e chave anon do Supabase  <- preencher
sw.js                 cache só da casca (preço nunca vem do cache)
dev/servidor-demo.mjs servidor local com dados FICTÍCIOS (PGlite + SQL reais do robô)
```

## Ver agora, sem Supabase

```
npm install
npm run demo        # http://localhost:5173
npm test            # testes de formatação e da escolha do ponto do CEP
```

O demo roda os SQL reais (`001`, `003`, `004`, `005` e `007` a `011`) num Postgres embutido, com lojas e preços inventados (marcados "(demo)").

## Ligar no Supabase real

1. No SQL Editor, rode nesta ordem: `001`, `003`, `004`, `005`, `006` (com as filiais preenchidas), `002`, `007` (permissões; sem ele o app recebe "permission denied"), `008` (imagem e categoria do produto), `009` (preço só de atacado fora do ranking), `010` (telas Início, Lista e Escanear) e `011` (categorias viram departamentos; os chips do Início dependem disso). Rode os dois ANTES de publicar esta versão do app.
2. Em `js/config.js`, preencha `supabaseUrl` e `supabaseAnonKey` (Project Settings > API). A chave anon é pública: quem protege os dados é o RLS, e o app só consegue ler.
3. Publique a pasta num host com **HTTPS**, que é obrigatório para o GPS e para instalar o app. Qualquer um destes serve, e todos são gratuitos:
   - Netlify Drop: arrastar a pasta `cestou-app` em app.netlify.com/drop;
   - Cloudflare Pages ou Vercel;
   - GitHub Pages.
4. No celular: abra o link e use "Adicionar à tela inicial".

Ao mudar arquivos depois de publicar, troque `VERSAO` em `sw.js` (ex.: `cestou-v2`), para os celulares pegarem a versão nova.

## Regras de exibição (aprovadas)

- Ordem: menor preço normal. "Mais perto" reordena por distância, mas "só no site" continua no fim.
- Preço exclusivo do e-commerce: fim da lista, sem "Mais barato", sem "+R$" e sem botão Rota.
- Atacadão: "R$ 7,29 un. | R$ 6,99 lev. 6+" quando há desconto por quantidade.
- Super Adega: "Limite: 12 un." e "Oferta até dd/mm".
- Preço com mais de 48 h: "visto há N dias" em laranja e aviso no card.
- Fardos e caixas fechadas só aparecem com "Incluir fardos e caixas".

## Mapa da tela de local

- **Leaflet 1.9.4** vem do unpkg (CSS e JS no `index.html`, com hash de integridade SRI). Não há build nem chave de API.
- **Quadros do OpenStreetMap** (`tile.openstreetmap.org`): servem para o piloto, com a atribuição visível no canto do mapa. A [política de uso](https://operations.osmfoundation.org/policies/tiles/) não aceita tráfego pesado. Se o app crescer, troque a URL em `js/mapa.js` por um provedor de quadros (MapTiler, Stadia, Carto etc.).
- **Pinos**: verde = dentro do raio, cinza = fora, ponto escuro = você. Tocar no pino abre o nome da loja (e a rede, se o nome não a contiver) e a distância. As lojas são lidas uma vez por sessão.
- **Sem internet ou com o CDN fora do ar**, o mapa some e a tela continua funcionando (GPS, CEP e raio).
- **CEP no DF**: a BrasilAPI às vezes devolve o centro de Brasília para CEPs de Ceilândia ou Taguatinga, a uns 20 km do lugar certo. Por isso o app confere a rua e a coordenada da BrasilAPI contra o bairro (OSM) antes de aceitar.
