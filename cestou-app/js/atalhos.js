// Atalhos fixos das telas: chips do Início, itens rápidos da Lista e locais prontos.

/** Departamentos que o robô grava em produtos.categoria (pela prateleira oficial do Atacadão). */
export const DEPARTAMENTOS = [
  'Grãos', 'Mercearia', 'Bebidas', 'Laticínios', 'Carnes e Frios', 'Hortifrúti', 'Limpeza', 'Higiene', 'Pet Shop',
];

/**
 * q = busca por nome; departamento = produtos daquele departamento,
 * com/sem = começos de nome (sem acento) que o chip quer ou deixa de fora.
 */
export const CHIPS_INICIO = [
  { rotulo: 'Arroz', q: 'arroz' },
  { rotulo: 'Feijão', q: 'feijão' },
  { rotulo: 'Café', q: 'café' },
  { rotulo: 'Óleo', q: 'óleo' },
  { rotulo: 'Leite', q: 'leite' },
  { rotulo: 'Açúcar', q: 'açúcar' },
  { rotulo: 'Limpeza', departamento: 'Limpeza' },
  { rotulo: 'Higiene', departamento: 'Higiene' },
  { rotulo: 'Carnes e Frios', departamento: 'Carnes e Frios' },
  { rotulo: 'Bebidas', departamento: 'Bebidas' },
  { rotulo: 'Hortifrúti', departamento: 'Hortifrúti' },
  { rotulo: 'Ovos', departamento: 'Hortifrúti', com: ['ovo'] },
  { rotulo: 'Manteiga e Queijo', departamento: 'Laticínios', com: ['manteiga', 'margarina', 'queijo'] },
  { rotulo: 'Macarrão', departamento: 'Mercearia', com: ['macarrao', 'massa', 'espaguete', 'lasanha'] },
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
