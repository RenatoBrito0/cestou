# Cestou · Web App (PWA)

Abas fixas: Início (Busca rápida com as buscas recentes primeiro, 3 quedas reais com "Ver todas", mapa compacto dos mercados no raio e quantos preços foram atualizados hoje), Buscar (ranking por filial e histórico), Lista (compara a cesta inteira por mercado) e Escanear (NFC-e pelo QR Code, pelo "Compartilhar" do Android ou colada). Local padrão: Ceilândia Sul, DF, 10 km. Tocar no local do topo ("Ceilândia Sul · 10 km") abre a folha "Raio e região": 5, 10, 20 ou 30 km e as regiões prontas com 1 toque; CEP e GPS ficam em "Alterar CEP ou usar minha localização".
É estático (HTML + CSS + JS, sem build). Os dados vêm do Supabase por RPCs (`cestou_buscar`, `cestou_ranking`, `cestou_historico` e as do SQL `010`), pela Edge Function `ler-nfce` (leitura da NFC-e) e pela leitura das tabelas públicas `produtos` e `lojas` (o mapa usa só lojas ativas com coordenada).

```
index.html            casca do app (cabeçalho verde, busca, área das telas)
css/app.css           identidade do protótipo (tema claro, #059669)
js/app.js             telas e rotas (#/inicio, #/quedas, #/busca, #/produto/<id>, #/historico/<produto>/<loja>, #/loja/<id>, #/lista, #/escanear, #/local)
js/lista.js           lista de compras no aparelho e comparação da cesta por mercado
js/atalhos.js         atalhos do Início, itens rápidos da lista e locais prontos
js/recentes.js        buscas recentes (só no aparelho), primeiro na Busca rápida
js/qr.js              leitor de QR da NFC-e pela câmera (lanterna, foco, zoom) e por foto (BarcodeDetector; reserva: jsQR do CDN com SRI)
js/leitor.js          partes puras do leitor: ajustes da câmera, tentativas na foto, realce do cupom apagado; sem DOM
js/nfce.js            o que chegou na tela Escanear (QR, link com token, chave, texto), validação da chave e o resumo da leitura; sem DOM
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

O demo roda os SQL reais (`001`, `003`, `004`, `005` e `007` a `017`) e a Edge Function `ler-nfce` (o mesmo `ler.ts`; a SEFAZ é a real) num Postgres embutido, com lojas e preços inventados (marcados "(demo)").

## Ligar no Supabase real

1. No SQL Editor, rode nesta ordem: `001`, `003`, `004`, `005`, `006` (com as filiais preenchidas), `002`, `007` (permissões; sem ele o app recebe "permission denied"), `008` (imagem e categoria do produto), `009` (preço só de atacado fora do ranking), `010` (telas Início e Lista), `011` (categorias viram departamentos; os chips do Início dependem disso), `012` (leitura da NFC-e), `013` (rede pela raiz do CNPJ), `014` (lojas novas), `015` (busca pelos nomes do produto em todas as redes), `016` (coordenadas das lojas do `014`) e `017` (Primor Ceilândia e revisão de loja nova da nota). Publique a Edge Function `ler-nfce` (veja o README do robô). Rode os dois ANTES de publicar esta versão do app.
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

## Leitura da NFC-e (tela Escanear)

1. A pessoa lê o QR Code: câmera ao vivo no topo (liga sozinha quando a permissão já foi dada), "Ler de uma foto", "Digitar a chave", "Colar link da nota" e, por último, "Colar texto da nota".
   - **Lanterna:** aparece só se a câmera disser que tem (`getCapabilities().torch`). Sem ela, o botão some e "Ler de uma foto" fica em destaque, com "Sem lanterna? Tire uma foto do QR com flash". A lanterna e a câmera desligam ao sair da tela ou quando o app vai para o fundo.
   - **Câmera:** traseira, até 1920x1080, foco contínuo e zoom de 1,5x a 2x quando a câmera deixa.
   - **Foto:** lida só no aparelho (não é enviada nem guardada). Tenta como veio, em cinza com contraste, reduzida a ~1000 px e girada 90°, 180° e 270°.
   - **Chave digitada:** formata em blocos de 4, conta "N de 44" e valida (DV, UF 53/52, modelo 65, mês não futuro e até 30 dias, emissão normal) com a mensagem de cada caso. Nota do DF emitida online abre só com a chave.
   - **Colar link da nota:** lê a área de transferência; se o navegador não deixar, foca o campo de texto com "Toque e segure para colar".
2. O app mostra "Abrir nota na SEFAZ": ela passa pela verificação, toca em "Visualizar NFC-e Detalhada" e compartilha a página com o Cestou. No iPhone, ou sem o app instalado, copia o endereço e toca em "Colar link da nota". O link com token fica só na memória da tela: não vai para o endereço da página nem para o armazenamento do aparelho.
3. A Edge Function lê os itens e o app mostra o resumo: loja, preços atualizados, produtos novos e "Ver preços desta loja".

Reserva: o texto da nota colado (ou compartilhado) também é lido, mas vai para conferência da equipe antes de mudar preço.
O "Compartilhar" é o `share_target` do manifest (POST). O `sw.js` devolve o conteúdo ao app no fragmento `#`, que não vai a servidor, log nem cache, e o app o apaga da barra de endereço na hora. Só funciona com o app instalado e servido em HTTPS.

## Mapa da tela de local

- **Leaflet 1.9.4** vem do unpkg (CSS e JS no `index.html`, com hash de integridade SRI). Não há build nem chave de API.
- **Quadros do OpenStreetMap** (`tile.openstreetmap.org`): servem para o piloto, com a atribuição visível no canto do mapa. A [política de uso](https://operations.osmfoundation.org/policies/tiles/) não aceita tráfego pesado. Se o app crescer, troque a URL em `js/mapa.js` por um provedor de quadros (MapTiler, Stadia, Carto etc.).
- **Pinos**: verde = dentro do raio, cinza = fora, ponto escuro = você. Tocar no pino abre o nome da loja (e a rede, se o nome não a contiver) e a distância. As lojas são lidas uma vez por sessão.
- **Sem internet ou com o CDN fora do ar**, o mapa some e a tela continua funcionando (GPS, CEP e raio).
- **CEP no DF**: a BrasilAPI às vezes devolve o centro de Brasília para CEPs de Ceilândia ou Taguatinga, a uns 20 km do lugar certo. Por isso o app confere a rua e a coordenada da BrasilAPI contra o bairro (OSM) antes de aceitar.
