# Cestou: contexto do projeto

Atualizado em 30/11/2026. Documento preparado para quem vai entrar no projeto agora.

O Cestou é um "Zoom de supermercado" para lojas físicas próximas: a pessoa busca um produto e vê, do menor para o maior preço, em qual filial perto dela ele está mais barato, a que distância e há quanto tempo o preço foi visto. Hoje existe só o conceito e um protótipo navegável com dados fictícios. Ainda não há código de produção nem repositório.

Legenda usada neste documento:

- **Decidido**: regra definida pelo Italo.
- **Proposta**: sugestão feita durante o protótipo, ainda não validada.
- **Hipótese**: ideia cogitada ou ponto não verificado.

## 1. Links e arquivos

| Item | Onde | Observação |
| --- | --- | --- |
| Protótipo navegável (HTML) | `cestou.html` neste pacote | Abre em qualquer navegador, no PC ou no celular, sem instalar nada. |
| Protótipo online | https://claude.ai/artifact/DYSxhcW9vPeKSJj8zFTwqC | Só abre se o Italo ativar o compartilhamento do link. Se não abrir, use o HTML. |
| Telas no Figma | https://www.figma.com/design/hDsTeJQeCm9KAx5nZHLxNR | Fica na equipe do Italo. É preciso que ele convide você no Figma. |

## 2. Regras de produto

| Regra | Status |
| --- | --- |
| Sem folhetos ou encartes. A busca é direta por produto, com resposta rápida e leve. | Decidido |
| Sem plano PRO e sem paywall. Toda consulta é gratuita. | Decidido |
| Sem delivery. O app mostra onde está mais barato e leva a pessoa até a loja (botão de rota), sem carrinho nem checkout. | Decidido |
| Sem cashback ou pontos no início. | Decidido |
| Cada filial é tratada separadamente, com preço, distância e carimbo de atualização próprios ("Atualizado hoje às 10:30", "Visto há 2h"). | Decidido |
| A busca padrão mostra só embalagens de varejo. Fardos e caixas fechadas aparecem só com filtro. Mostrar preço proporcional (por kg, litro ou unidade). | Decidido |
| Login com Google ou e-mail, com o botão "Continuar sem login" sempre visível. Consultar não exige conta. | Decidido |
| Depois do login (ou de pular), o app pede o CEP ou a localização e o raio de busca (5, 10, 20 ou 30 km). | Decidido |

## 3. Identidade visual

| Elemento | Definição | Status |
| --- | --- | --- |
| Tema | Sempre claro, fundo branco, mesmo com o celular em modo escuro. | Decidido |
| Cor da marca | Verde esmeralda #059669 (cabeçalho, raio ativo, aba ativa). Trocou o vermelho inicial para não parecer app de delivery. | Decidido |
| Menor preço | Verde #16A34A, com selo "Mais barato" em fundo verde claro. | Decidido |
| Acréscimo em relação ao 1º lugar | Vermelho #DC2626, por exemplo "+R$ 0,30 (+1,3%)". | Decidido |
| Estilo geral | Limpo, mobile-first, sem banners. Não deve lembrar iFood ou Rappi. | Decidido |

## 4. Região piloto e mercados

- **Ceilândia (DF)**, onde o Italo mora, e **Águas Lindas (GO)**, onde um amigo vai testar. Os dois testes também validam se mercados de cidades diferentes não se misturam.
- Redes citadas: Atacadão, Supercei, Primor, Adega e São Jorge.
- No protótipo, as filiais, endereços, coordenadas e preços são **fictícios**. As faixas de CEP usadas (722xx para Ceilândia, 72910 a 72929 para Águas Lindas) foram aproximadas e **não foram conferidas nos Correios**.

## 5. O que o protótipo já mostra

1. **Login e localização:** Google e e-mail simulados, "Continuar sem login", CEP com validação ou GPS, e escolha do raio.
2. **Busca e ranking:** filiais do menor para o maior preço, com preço proporcional, diferença em R$ e %, distância e horário. Ordenação por menor preço, menor distância ou maior economia.
3. **Histórico de preço:** gráfico de 30 dias com menor preço, média e preço atual, e selos "Queda real", "Em alta" ou "Promoção maquiada".
4. **Lista de compras:** a foto de uma lista em papel vira produtos padronizados, com o total por mercado e a sugestão de dividir a compra em 2 lojas quando compensa. A leitura da foto é simulada e sempre devolve o mesmo exemplo.
5. **"Preço diferente ou acabou?":** confirmar o preço, informar outro valor ou marcar como esgotado, com foto da etiqueta e GPS simulado.
6. **Alertas:** sininho por produto, notificação simulada e radar de itens abaixo da média.
7. **Simulador de eventos** (botão do frasco no topo): dispara queda de preço, relato de outro cliente, leitura da lista e envelhecimento dos dados.

Regras que o protótipo assume e que ainda são **propostas**:

- Um relato com foto e GPS atualiza o preço na hora. Os demais viram aviso até uma segunda confirmação.
- Preço com mais de 48h ganha aviso de desatualizado.
- "Promoção maquiada" é quando o preço subiu cerca de 2 semanas antes e depois voltou ao valor anterior.
- O radar considera itens 6% ou mais abaixo da média de 30 dias da loja.

## 6. Fontes de dados cogitadas

| Fonte | Como funcionaria | Status e riscos |
| --- | --- | --- |
| QR Code da NFC-e (SEFAZ-DF) | O usuário escaneia a nota fiscal. Um serviço lê a página pública da nota e grava itens, preços e o CNPJ da filial. | Principal aposta. **Não verificado:** se a página tem captcha ou se dá para ler os itens de forma automática. Nem toda nota traz o código de barras (EAN). |
| Coleta nos sites das redes (scraping) | Um robô coleta os preços online das redes 2 ou 3 vezes ao dia. | Hipótese. Termos de uso costumam proibir e há bloqueio anti-robô. Serve como complemento, não como base. |
| Painel gratuito do lojista | O dono do mercado cadastra os preços ou sobe uma planilha. Também há a ideia de um botão "Sou dono deste mercado". | Hipótese. Útil para mercados pequenos. Depende de adesão. |

A ideia é ligar tudo pelo código de barras (EAN) do produto e pelo CNPJ da filial.

## 7. Funções desejadas para o app real

- Lista de compras por foto do papel, com total por mercado.
- Histórico de preços e selo de promoção real.
- Botão "preço errado" com trava de GPS (só vale estando na loja).
- Alertas de queda de preço.

## 8. Stack cogitada (nada escolhido)

| Camada | Opções em discussão |
| --- | --- |
| App | React Native com Expo, ou Flutter |
| Backend e banco | Supabase (autenticação, Postgres e busca por raio) |
| Leitor da NFC-e | Serviço em Node.js ou Python |
| Notificações | Firebase Cloud Messaging ou OneSignal (sugestão, não discutida) |

## 9. Referências estudadas

| App | O que se aproveita | O que se evita |
| --- | --- | --- |
| GroceryChop | Layout do resultado: selo de melhor preço, diferença em R$ e %, horário. | Plano PRO e a coleta ao vivo lenta (cerca de 50 s por busca). |
| Menor Preço Nota Legal (GDF) | Já usa dados oficiais da NFC-e no DF. | É o concorrente direto em dados. O Cestou precisa ganhar na experiência, na lista por foto e nos alertas. |
| Tiendeo e Ofertolino | Mostram a demanda por comparar ofertas. | Encartes pesados e lentos de abrir. |

## 10. Decisões em aberto

- Qual stack usar: React Native/Expo ou Flutter.
- Se a página da NFC-e da SEFAZ-DF pode ser lida automaticamente (captcha, formato, presença de EAN).
- Como unir nomes diferentes do mesmo produto quando a nota não traz o EAN (ex.: "ARR T JOAO 5K").
- Qual o peso do scraping, dado o risco jurídico e técnico.
- Validar as regras propostas do item 5 (relato com foto e GPS, 48h, promoção maquiada, radar de 6%).
- Como ter preços suficientes no primeiro dia, para o app não abrir vazio.
- Se e como envolver os lojistas pelo painel gratuito.

## 11. Próximos passos sugeridos

1. Prova de conceito pequena: ler o QR Code de uma nota real do DF e gravar os itens com CNPJ e EAN.
2. Escrever o documento de requisitos do MVP com base neste contexto.
3. Escolher a stack e criar o repositório.
4. Teste de campo em Ceilândia e Águas Lindas com notas reais.
