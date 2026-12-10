/** Oferta já traduzida do JSON do site para o formato do Cestou. */
export interface OfertaColetada {
  idExternoProduto: string;          // ID fixo do produto/SKU no site da rede
  sku: string | null;
  gtinBruto: string | null;          // EAN como veio do site (normalizado depois)
  nome: string;
  marca: string | null;
  categoria: string | null;
  porPeso: boolean;                  // true: preco é por kg
  preco: number;                     // por unidade de venda, ou por kg se porPeso
  precoLista: number | null;         // "de R$ X"
  precoAtacado: number | null;       // "a partir de N un."
  qtdMinAtacado: number | null;
  limiteMaximoUnidades: number | null;
  disponivel: boolean;
  url: string | null;
  promoAte: string | null;           // fim da promoção (ISO); depois disso o preço sai do ranking
  soSite: boolean;                   // preço exclusivo do e-commerce (não vale na loja física)
  soAtacado?: boolean;               // só vende a partir de N unidades (sem preço unitário): fica fora do ranking unitário
  imagemUrl?: string | null;         // foto do produto (URL do CDN da rede)
}

/** Linha enviada para a função cestou_registrar_coleta (snake_case = jsonb). */
export interface LinhaPreco {
  id_externo_produto: string;
  sku: string | null;
  gtin: string | null;
  codigo_interno: string | null;
  nome: string;
  marca: string | null;
  categoria: string | null;
  unidade: 'UN' | 'KG';
  por_peso: boolean;
  conteudo_qtd: number | null;       // 5 (kg), 0.9 (l), 30 (un): base para preço por kg/l/un
  conteudo_un: 'kg' | 'l' | 'un' | null;
  preco: number;
  preco_lista: number | null;
  preco_atacado: number | null;
  qtd_min_atacado: number | null;
  limite_maximo_unidades: number | null;
  disponivel: boolean;
  url: string | null;
  promo_ate: string | null;
  so_site: boolean;
  so_atacado: boolean;
  imagem_url?: string | null;
}

/** Onde está cada campo no JSON de um site que não é VTEX. Caminhos tipo "data.items[0].price". */
export interface MapaCampos {
  lista: string;
  id: string;
  nome: string;
  preco: string;
  precoLista?: string;
  gtin?: string;
  marca?: string;
  categoria?: string;
  limite?: string;
  precoAtacado?: string;             // Atacadão: lowPrice ("a partir de N un.")
  qtdMinAtacado?: string;            // Atacadão: minQuantity
  promoAte?: string;                 // Super Adega: end_date
  soSite?: string;                   // Super Adega: exclusive_for_ecommerce
  disponivel?: string;
  unidade?: string;
  url?: string;
  sku?: string;
  total?: string;
}

/**
 * Requisição que "escolhe a loja" (ex.: POST do CEP, login anônimo) e devolve
 * cookies de sessão e/ou valores no corpo (token, storeId).
 * Tudo aceita {variaveis}: {loja}, {cep} e o que os passos anteriores extraíram.
 */
export interface Preparo {
  url: string;
  metodo?: string;
  corpo?: string;
  headers?: Record<string, string>;
  /** nomeDaVariavel -> caminho no JSON da resposta. Ex.: { "token": "data.access_token" } */
  extrair?: Record<string, string>;
}

/** Conteúdo de coleta_config.config */
export interface ConfigColeta {
  baseUrl: string;
  consultas: string[];               // termos de busca, ou caminhos de categoria começando com "/"
  tamanhoPagina?: number;            // padrão 20
  maxPaginas?: number;               // trava por consulta, padrão 50
  intervaloMs?: number;              // pausa mínima entre requisições ao mesmo site, padrão 2500
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  params?: Record<string, string>;
  // VTEX
  salesChannel?: string;
  regionId?: string;
  cepLoja?: string;
  sellerId?: string;
  // Atacadão (FastStore): id_externo_loja = seller; quantos produtos por termo buscar o preço
  maxProdutosPorTermo?: number;
  // JSON configurável
  urlBusca?: string;                 // com {consulta} {pagina} {offset} {tamanho} {loja} {cep} + variáveis do preparo
  metodoBusca?: string;              // GET (padrão) ou POST (GraphQL, buscas com corpo)
  corpoBusca?: string;               // mesmo esquema de {variaveis}; valores entram já escapados para JSON
  paginaInicial?: number;            // 0 ou 1
  preparo?: Preparo | Preparo[];     // vários passos: ex. 1) login anônimo -> token, 2) define loja
  mapa?: MapaCampos;
  // Comum
  usarCesta?: boolean;               // soma os termos de cesta_itens às consultas
  maxPaginasCesta?: number;          // páginas por termo da cesta (padrão 2: busca é específica)
  limiteVariacao?: number;           // variação acima disso (0.5 = 50%) vai para quarentena
}

/** Um alvo = uma região de preço de uma rede (pode valer para várias filiais). */
export interface Alvo {
  configId: string;
  redeId: string;
  redeSlug: string;
  plataforma: string;
  idExternoLoja: string;
  lojaIds: string[];
  nomeLojas: string;
  config: ConfigColeta;
}

export interface PaginaColetada {
  ofertas: OfertaColetada[];
  temMais: boolean;
}

export interface Fonte {
  preparar?(): Promise<void>;
  coletarPagina(consulta: string, pagina: number): Promise<PaginaColetada>;
  /**
   * Modo "reconferir": preço atual de um produto já conhecido, pelo id_externo_produto, sem refazer
   * a busca. null = a loja não vende mais / sem preço. Fontes sem este método são puladas nesse modo.
   */
  reconferirProduto?(idExternoProduto: string): Promise<OfertaColetada | null>;
}

export interface Resumo {
  alvo: string;
  paginas: number;
  itens: number;
  novos: number;
  alterados: number;
  iguais: number;
  suspeitos: number;
  erros: number;
  ms: number;
  status: 'ok' | 'parcial' | 'bloqueado' | 'falhou';
  mensagem?: string;
}
