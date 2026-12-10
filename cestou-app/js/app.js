// Cestou PWA: Localização -> Busca -> Ranking por filial -> Histórico.
// Rotas por hash (o botão voltar do celular funciona): #/local, #/busca, #/produto/<id>, #/historico/<produto>/<loja>
import * as api from './api.js';
import * as f from './format.js';
import { svgHistorico } from './grafico.js';
import * as loc from './local.js';
import { criarMapa } from './mapa.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tela = $('#tela');
// Miniatura do produto (imagem do cadastro da rede). Sem imagem, ou se ela falhar, fica um quadrado vazio.
const miniatura = (url, classe) => {
  const u = f.urlImagem(url);
  return u
    ? `<img class="${classe}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.removeAttribute('src');this.classList.add('vazia')">`
    : `<span class="${classe} vazia" aria-hidden="true"></span>`;
};
const campoBusca = $('#q');

const estado = {
  local: loc.carregar(),
  q: sessionStorage.getItem('cestou.q') ?? '',
  fardos: false,
  resultados: [],
  produtos: new Map(), // id -> produto (vindo da busca), para o cabeçalho do ranking
  ranking: new Map(),  // produtoId -> linhas
  ordem: 'preco',
  buscaCtrl: null,
  mapa: null,      // mapa da tela de local (destruído ao sair dela)
  lojasMapa: null, // pinos: carregados uma vez por sessão
};

const ICONE = {
  pin: '<svg class="i" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  rota: '<svg class="i" viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>',
  hist: '<svg class="i" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  voltar: '<svg class="i" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  coroa: '<svg class="i coroa" viewBox="0 0 24 24"><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5L3 8z"/></svg>',
  gps: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg>',
};

// ---------------------------------------------------------------- roteador
function irPara(hash) {
  if (location.hash !== hash) location.hash = hash;
  else render();
}

function render() {
  const [rota, a, b] = location.hash.replace(/^#\/?/, '').split('/');
  atualizarCabecalho();
  estado.mapa?.remover();
  estado.mapa = null;
  if (!estado.local && rota !== 'local') return irPara('#/local');
  window.scrollTo(0, 0);
  switch (rota) {
    case 'local': return telaLocal();
    case 'produto': return telaRanking(decodeURIComponent(a));
    case 'historico': return telaHistorico(decodeURIComponent(a), decodeURIComponent(b));
    default: return telaBusca();
  }
}

function atualizarCabecalho() {
  const l = estado.local;
  $('#loc-txt').textContent = l ? `${l.rotulo} · ${l.raio} km` : 'Escolher local';
  $('#busca-wrap').hidden = location.hash.startsWith('#/local');
  $('#demo').hidden = !api.modoDemo;
}

function mensagem(titulo, texto = '', classe = '') {
  return `<div class="vazio ${classe}"><p class="vazio-t">${esc(titulo)}</p>${texto ? `<p>${esc(texto)}</p>` : ''}</div>`;
}

function erroNaTela(e, tentarDeNovo) {
  tela.innerHTML = mensagem('Algo deu errado', e?.message ?? 'Tente de novo.', 'erro') +
    '<div class="centro"><button class="btn" id="denovo">Tentar de novo</button></div>';
  $('#denovo').onclick = tentarDeNovo;
}

// ---------------------------------------------------------------- 1. Localização
function telaLocal() {
  const atual = estado.local;
  let escolhido = atual ? { ...atual } : null;
  let raio = atual?.raio ?? 10;

  tela.innerHTML = `
    <section class="card">
      <h1 class="titulo">Onde você está?</h1>
      <p class="sub">Mostramos os preços das filiais perto de você. Fica salvo só neste aparelho.</p>
      <button class="btn btn-cheio" id="gps">${ICONE.gps} Usar minha localização</button>
      <div class="ou"><span>ou</span></div>
      <form id="form-cep" class="linha">
        <input id="cep" inputmode="numeric" autocomplete="postal-code" placeholder="CEP (ex.: 72215-110)" maxlength="9" aria-label="CEP">
        <button class="btn" type="submit">OK</button>
      </form>
      <p class="aviso" id="loc-msg" role="status"></p>
      <h2 class="titulo2">Raio de busca</h2>
      <div class="chips" id="raios">
        ${loc.RAIOS.map((r) => `<button class="chip" aria-pressed="${r === raio}" data-r="${r}">${r} km</button>`).join('')}
      </div>
      <div class="mapa" id="mapa" role="region" aria-label="Mapa com o raio de busca e as lojas"></div>
      <p class="mapa-legenda" id="mapa-legenda" hidden>
        <span class="leg"><span class="bolinha voce"></span>você</span><span class="leg"><span class="bolinha dentro"></span>no raio</span><span class="leg"><span class="bolinha fora"></span>fora do raio</span><span class="leg dica">toque no pino para ver a loja</span>
      </p>
      <button class="btn btn-cheio" id="confirmar" ${escolhido ? '' : 'disabled'}>Ver preços</button>
    </section>`;

  const msg = $('#loc-msg');
  const mapa = criarMapa($('#mapa'));
  estado.mapa = mapa;
  if (mapa) {
    $('#mapa-legenda').hidden = false;
    estado.lojasMapa ??= api.lojasNoMapa().catch((e) => {
      console.error('[mapa] lojas', e);
      estado.lojasMapa = null; // tenta de novo na próxima vez que abrir a tela
      return [];
    });
    estado.lojasMapa.then((lojas) => {
      if (estado.mapa === mapa) mapa.mostrarLojas(lojas); // a pessoa pode ter saído da tela
    });
  } else {
    $('#mapa').hidden = true;
  }

  const mostrar = (l) => {
    escolhido = l;
    mapa?.marcarLocal(l, raio);
    const nota = { cidade: ' (aproximado pela cidade: prefira o GPS)', bairro: ' (aproximado pelo bairro)' }[l.precisao] ?? '';
    msg.className = 'aviso ok';
    msg.textContent = `📍 ${l.rotulo}${nota}`;
    $('#confirmar').disabled = false;
  };
  if (escolhido) mostrar(escolhido);

  $('#cep').addEventListener('input', (e) => {
    const d = e.target.value.replace(/\D/g, '').slice(0, 8);
    e.target.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
  });
  $('#form-cep').onsubmit = async (e) => {
    e.preventDefault();
    msg.className = 'aviso';
    msg.textContent = 'Procurando o CEP...';
    try { mostrar(await loc.porCep($('#cep').value)); }
    catch (err) { msg.className = 'aviso erro'; msg.textContent = err.message; }
  };
  $('#gps').onclick = async () => {
    msg.className = 'aviso';
    msg.textContent = 'Pegando a localização...';
    try { mostrar(await loc.porGps()); }
    catch (err) { msg.className = 'aviso erro'; msg.textContent = err.message; }
  };
  $('#raios').onclick = (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    raio = Number(b.dataset.r);
    $('#raios').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
    mapa?.mudarRaio(raio);
  };
  $('#confirmar').onclick = () => {
    estado.local = { ...escolhido, raio };
    loc.salvar(estado.local);
    // resultados e rankings eram do local/raio anterior: a tela de busca refaz a consulta
    estado.ranking.clear();
    estado.resultados = [];
    irPara('#/busca');
  };
}

// ---------------------------------------------------------------- 2. Busca
function telaBusca() {
  campoBusca.value = estado.q;
  tela.innerHTML = `
    <div class="barra">
      <label class="interruptor"><input type="checkbox" id="fardos" ${estado.fardos ? 'checked' : ''}> Incluir fardos e caixas</label>
    </div>
    <div id="resultados"></div>`;
  $('#fardos').onchange = (e) => { estado.fardos = e.target.checked; buscarAgora(); };
  if (estado.q.trim().length >= 2) {
    estado.resultados.length ? desenharResultados() : buscarAgora();
  } else {
    $('#resultados').innerHTML = mensagem('O que você vai comprar?', 'Digite um produto: "arroz 5kg", "café", "tomate", "óleo".');
    setTimeout(() => campoBusca.focus(), 50);
  }
}

let atraso;
campoBusca.addEventListener('input', () => {
  estado.q = campoBusca.value;
  sessionStorage.setItem('cestou.q', estado.q);
  if (!location.hash.startsWith('#/busca') && location.hash !== '') irPara('#/busca');
  $('#resultados')?.classList.add('antigo'); // resultado da busca anterior não pode ser tocado
  clearTimeout(atraso);
  atraso = setTimeout(buscarAgora, 350);
});
$('#form-busca').addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(atraso);
  campoBusca.blur();
  if (!location.hash.startsWith('#/busca')) irPara('#/busca');
  buscarAgora();
});

async function buscarAgora() {
  const alvo = $('#resultados');
  if (!alvo) return;
  alvo.classList.remove('antigo');
  const q = estado.q.trim();
  estado.buscaCtrl?.abort();
  if (q.length < 2) {
    estado.resultados = [];
    alvo.innerHTML = mensagem('O que você vai comprar?', 'Digite pelo menos 2 letras.');
    return;
  }
  const ctrl = (estado.buscaCtrl = new AbortController());
  alvo.innerHTML = '<div class="carregando" aria-label="Buscando">Buscando…</div>';
  try {
    const { lat, lng, raio } = estado.local;
    const rows = await api.buscar({ q, lat, lng, raio, fardos: estado.fardos }, ctrl.signal);
    if (ctrl.signal.aborted) return;
    estado.resultados = rows;
    rows.forEach((p) => estado.produtos.set(p.produto_id, p));
    desenharResultados();
  } catch (e) {
    if (e.name === 'AbortError') return;
    alvo.innerHTML = mensagem('Não deu para buscar', e.message, 'erro');
  }
}

function desenharResultados() {
  const alvo = $('#resultados');
  if (!alvo) return;
  const rows = estado.resultados;
  if (!rows.length) {
    alvo.innerHTML = mensagem(
      `Nada encontrado para "${estado.q.trim()}"`,
      `Em até ${estado.local.raio} km. Tente outra palavra ou aumente o raio.`,
    ) + '<div class="centro"><a class="btn" href="#/local">Mudar local ou raio</a></div>';
    return;
  }
  alvo.innerHTML = `<ul class="lista">${rows.map((p) => {
    const cont = f.conteudo(p.conteudo_qtd, p.conteudo_un);
    const ref = f.precoRef(p.menor_preco_ref, p.un_ref);
    return `<li><a class="prod" href="#/produto/${encodeURIComponent(p.produto_id)}">
      ${miniatura(p.imagem_url, 'prod-img')}
      <div class="prod-info">
        <span class="prod-nome">${esc(p.nome)}</span>
        <span class="prod-meta">${[p.marca, cont, p.por_peso ? 'preço por kg' : ''].filter(Boolean).map(esc).join(' · ')}</span>
        ${p.categoria ? `<span class="prod-cat">${esc(p.categoria)}</span>` : ''}
      </div>
      <div class="prod-preco">
        ${p.menor_preco != null
          ? `<span class="de">a partir de</span><span class="preco num">${f.moeda(p.menor_preco)}</span>${ref && !p.por_peso ? `<span class="ref num">${ref}</span>` : ''}`
          : '<span class="de">só no site</span>'}
        <span class="nlojas">${p.lojas} loja${p.lojas > 1 ? 's' : ''}</span>
      </div></a></li>`;
  }).join('')}</ul>`;
}

// ---------------------------------------------------------------- 3. Ranking por filial
async function telaRanking(produtoId) {
  estado.ordem = 'preco'; // todo produto abre pelo menor preço
  tela.innerHTML = `<a class="voltar" href="#/busca">${ICONE.voltar} Resultados</a><div id="cab"></div><div id="rk"><div class="carregando">Carregando preços…</div></div>`;
  try {
    let prod = estado.produtos.get(produtoId);
    const [rows, p2] = await Promise.all([
      estado.ranking.get(produtoId) ?? api.ranking({ produtoId, ...estado.local }),
      prod ? null : api.produto(produtoId),
    ]);
    prod = prod ?? p2;
    estado.ranking.set(produtoId, rows);
    if (!location.hash.startsWith(`#/produto/${encodeURIComponent(produtoId)}`)) return; // usuário saiu
    const cont = prod ? f.conteudo(prod.conteudo_qtd, prod.conteudo_un) : '';
    $('#cab').innerHTML = `<header class="cab-prod">
        ${miniatura(prod?.imagem_url, 'cab-img')}
        <div>
          <h1>${esc(prod?.nome ?? 'Produto')}</h1>
          <p>${[prod?.marca, cont, prod?.categoria].filter(Boolean).map(esc).join(' · ')}</p>
        </div>
      </header>
      <div class="seg" role="group" aria-label="Ordenar">
        <button data-o="preco" aria-pressed="${estado.ordem === 'preco'}">Menor preço</button>
        <button data-o="dist" aria-pressed="${estado.ordem === 'dist'}">Mais perto</button>
      </div>`;
    $('#cab .seg').onclick = (e) => {
      const b = e.target.closest('[data-o]');
      if (!b) return;
      estado.ordem = b.dataset.o;
      $('#cab .seg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      desenharRanking(produtoId, rows);
    };
    desenharRanking(produtoId, rows);
  } catch (e) {
    erroNaTela(e, () => { estado.ranking.delete(produtoId); render(); });
  }
}

function desenharRanking(produtoId, rows) {
  const alvo = $('#rk');
  if (!rows.length) {
    alvo.innerHTML = mensagem('Nenhuma filial com preço no raio', `Em até ${estado.local.raio} km.`) +
      '<div class="centro"><a class="btn" href="#/local">Aumentar o raio</a></div>';
    return;
  }
  // "Mais perto" reordena só as ofertas de loja; as "só no site" continuam no fim (regra aprovada)
  const lista = [...rows].sort((a, b) =>
    estado.ordem === 'dist'
      ? (a.so_site - b.so_site) || (a.distancia_km - b.distancia_km)
      : a.posicao - b.posicao);

  alvo.innerHTML = `<ol class="ranking">${lista.map((r) => cartao(produtoId, r)).join('')}</ol>
    <p class="rodape">Preços coletados dos sites das redes e anotados nas lojas. Confira na gôndola.</p>`;
}

function cartao(produtoId, r) {
  const idade = f.idade(r.horas_desde);
  const diff = f.textoDiferenca(r.diff_reais, r.diff_pct);
  const atacado = f.textoAtacado(r.preco, r.preco_atacado, r.qtd_min_atacado);
  const ref = f.precoRef(r.preco_ref, r.un_ref);
  const tags = [
    r.mais_barato ? '<span class="tag melhor">Mais barato</span>' : '',
    diff ? `<span class="tag diff num">${diff}</span>` : '',
    r.so_site ? '<span class="tag site">Só no site</span>' : '',
    r.limite_maximo_unidades ? `<span class="tag limite">Limite: ${r.limite_maximo_unidades} un.</span>` : '',
    r.promo_ate ? `<span class="tag promo">Oferta até ${f.diaMes(r.promo_ate)}</span>` : '',
  ].join('');

  return `<li class="oferta ${r.mais_barato ? 'melhor' : ''} ${r.so_site ? 'so-site' : ''}">
    <div class="of-topo">
      <span class="pos">${r.mais_barato ? ICONE.coroa : ''}${r.so_site ? '–' : esc(r.posicao)}</span>
      <div class="of-loja">
        <span class="loja">${esc(r.loja)}</span>
        <span class="meta">${esc(f.distancia(r.distancia_km))} · <span class="${idade.velho ? 'velho' : 'fresco'}">${esc(idade.texto)}</span> · ${esc(f.ROTULO_FONTE[r.fonte] ?? r.fonte)}</span>
      </div>
      <div class="of-preco">
        <span class="preco num">${f.moeda(r.preco)}</span>
        ${ref ? `<span class="ref num">${ref}</span>` : ''}
      </div>
    </div>
    ${atacado ? `<div class="atacado num">${atacado}</div>` : ''}
    ${tags ? `<div class="tags">${tags}</div>` : ''}
    ${idade.velho ? '<div class="alerta">Preço com mais de 2 dias: pode ter mudado.</div>' : ''}
    <div class="acoes">
      <a class="btn btn-mini" href="#/historico/${encodeURIComponent(produtoId)}/${encodeURIComponent(r.loja_id)}">${ICONE.hist} Histórico</a>
      ${r.so_site ? '' : `<a class="btn btn-mini btn-rota" href="${f.urlRota(r.lat, r.lng)}" target="_blank" rel="noopener">${ICONE.rota} Rota</a>`}
    </div>
  </li>`;
}

// ---------------------------------------------------------------- 4. Histórico
async function telaHistorico(produtoId, lojaId) {
  tela.innerHTML = `<a class="voltar" href="#/produto/${encodeURIComponent(produtoId)}">${ICONE.voltar} Filiais</a><div id="hist"><div class="carregando">Carregando histórico…</div></div>`;
  try {
    const linhaRk = estado.ranking.get(produtoId)?.find((r) => r.loja_id === lojaId);
    const [pontos, prod, loja] = await Promise.all([
      api.historico({ produtoId, lojaId, dias: 30 }),
      estado.produtos.get(produtoId) ?? api.produto(produtoId),
      linhaRk ? { nome: linhaRk.loja } : api.loja(lojaId),
    ]);
    const alvo = $('#hist');
    if (!alvo) return;
    const st = f.estatisticas(pontos);
    if (!st) {
      alvo.innerHTML = mensagem('Ainda sem histórico', 'Este preço começou a ser acompanhado agora.');
      return;
    }
    const mudancas = pontos.slice(1).map((p, i) => ({ ...p, antes: Number(pontos[i].preco) })).reverse();
    alvo.innerHTML = `
      <header class="cab-prod"><h1>${esc(prod?.nome ?? 'Produto')}</h1><p>${esc(loja?.nome ?? '')} · últimos 30 dias</p></header>
      <section class="card">
        <div class="stats">
          <div><span>Atual</span><b class="num">${f.moeda(st.atual)}</b></div>
          <div><span>Menor</span><b class="num verde">${f.moeda(st.min)}</b></div>
          <div><span>Média</span><b class="num">${f.moeda(st.media)}</b></div>
          <div><span>Maior</span><b class="num">${f.moeda(st.max)}</b></div>
        </div>
        ${svgHistorico(pontos, { media: st.media })}
        <p class="legenda"><i class="lg-linha"></i> preço <i class="lg-media"></i> média do período</p>
      </section>
      <section class="card">
        <h2 class="titulo2">Mudanças de preço</h2>
        ${mudancas.length
          ? `<ul class="mudancas">${mudancas.map((m) => {
              const sobe = Number(m.preco) > m.antes;
              return `<li><span>${f.diaMes(m.registrado_em)}</span><span class="num">${f.moeda(m.antes)} → <b class="${sobe ? 'sobe' : 'desce'}">${f.moeda(m.preco)}</b></span><span class="fonte">${esc(f.ROTULO_FONTE[m.fonte] ?? m.fonte)}</span></li>`;
            }).join('')}</ul>`
          : '<p class="sub">Sem mudanças no período.</p>'}
      </section>`;
  } catch (e) {
    erroNaTela(e, render);
  }
}

// ---------------------------------------------------------------- início
window.addEventListener('hashchange', render);
render();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[sw]', e));
}
