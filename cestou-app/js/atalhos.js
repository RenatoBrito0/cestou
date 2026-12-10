// Atalhos fixos das telas: chips do Início, itens rápidos da Lista e locais prontos.

/**
 * q = busca por nome; categorias = trechos das categorias do Atacadão (sem acento),
 * que são finas ("Detergente", "Creme dental"): "Limpeza" e "Higiene" juntam várias.
 */
export const CHIPS_INICIO = [
  { rotulo: 'Arroz', q: 'arroz' },
  { rotulo: 'Feijão', q: 'feijão' },
  { rotulo: 'Café', q: 'café' },
  { rotulo: 'Óleo', q: 'óleo' },
  { rotulo: 'Leite', q: 'leite' },
  { rotulo: 'Açúcar', q: 'açúcar' },
  { rotulo: 'Limpeza', categorias: ['detergente', 'lava roupa', 'amaciante', 'sabao', 'agua sanitaria', 'desinfetante', 'limpador', 'alcool', 'esponja', 'multiuso'] },
  { rotulo: 'Higiene', categorias: ['creme dental', 'sabonete', 'folha dupla', 'folha simples', 'papel higienico', 'absorvente', 'desodorante', 'shampoo', 'condicionador', 'escova dental', 'fio dental'] },
];

/** Itens livres da Lista: cada filial entra com o produto mais barato que tem todas as palavras. */
export const ITENS_RAPIDOS = ['Arroz 5kg', 'Feijão 1kg', 'Café 500g', 'Óleo', 'Papel higiênico'];

/**
 * Locais de um toque. Águas Lindas já vem com 30 km: o Atacadão monitorado mais perto
 * (Taguatinga, QNL) fica a ~22 km.
 */
export const LOCAIS_PRONTOS = [
  { rotulo: 'Ceilândia Sul, DF', lat: -15.8377, lng: -48.1033, raio: 10, precisao: 'bairro' },
  { rotulo: 'Águas Lindas, GO', lat: -15.7617, lng: -48.2817, raio: 30, precisao: 'bairro' },
];

export const LOCAL_PADRAO = LOCAIS_PRONTOS[0];
