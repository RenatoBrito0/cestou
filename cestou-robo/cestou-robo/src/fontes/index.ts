import type { Alvo, Fonte } from '../tipos.js';
import { criarFonteAtacadao } from './atacadao.js';
import { criarFonteJson } from './jsonConfiguravel.js';
import { criarFonteVtex } from './vtex.js';

export function criarFonte(alvo: Alvo): Fonte {
  switch (alvo.plataforma) {
    case 'vtex':
      return criarFonteVtex(alvo);
    case 'faststore':
      return criarFonteAtacadao(alvo);
    case 'json':
      return criarFonteJson(alvo);
    default:
      throw new Error(`Plataforma sem adaptador: ${alvo.plataforma}`);
  }
}
