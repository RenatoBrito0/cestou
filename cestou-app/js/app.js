// Cestou PWA. Abas: Início, Buscar, Lista, Escanear. Rotas por hash (o voltar do celular funciona):
// #/inicio, #/quedas, #/busca, #/produto/<id>, #/historico/<produto>/<loja>, #/loja/<id>, #/lista, #/escanear, #/local
import * as api from './api.js';
import { CHIPS_INICIO, ITENS_RAPIDOS, LOCAIS_PRONTOS, LOCAL_PADRAO } from './atalhos.js';
import * as f from './format.js';
import { svgHistorico } from './grafico.js';
import * as L from './lista.js';
import * as loc from './local.js';
import { criarMapa } from './mapa.js';
import * as rec from './recentes.js';
import * as nfce from './nfce.js';
import { lerQr, lerQrDeImagem, qrSuportado } from './qr.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tela = $('#tela');
const campoBusca = $('#q');

// Miniatura do produto (imagem do cadastro da rede). Sem imagem, ou se ela falhar, fica um quadrado vazio.
const miniatura = (url, classe) => {
  const u = f.urlImagem(url);
  return u
    ? `<img class="${classe}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.removeAttribute('src');this.classList.add('vazia')">`
    : `<span class="${classe} vazia" aria-hidden="true"></span>`;
};
// Preço em forma de etiqueta de gôndola: R$ pequeno, reais grandes, centavos em cima
const etiqueta = (v, classe = '') => {
  const e = f.etiqueta(v);
  return e
    ? `<span class="etq ${classe}" aria-label="${esc(f.moeda(v))}"><span class="etq-rs" aria-hidden="true">R$</span><span class="etq-r" aria-hidden="true">${e.reais}</span><span class="etq-c" aria-hidden="true">,${e.centavos}</span></span>`
    : '';
};

const estado = {
  local: loc.carregar() ?? { ...LOCAL_PADRAO },
  q: sessionStorage.getItem('cestou.q') ?? '',
  categoria: null,   // chip de departamento escolhido no Início ({ rotulo, departamento, com, sem })
  fardos: false,
  resultados: [],
  produtos: new Map(), // id -> produto (vindo da busca), para o cabeçalho do ranking
  ranking: new Map(),  // produtoId -> linhas
  ordem: 'preco',
  buscaCtrl: null,
  mapa: null,      // mapa da tela de local (destruído ao sair dela)
  lojasMapa: null, // pinos: carregados uma vez por sessão
  inicio: null,    // { chave, quedas, lojas } do local/raio atual
  lista: L.carregar(),
  lojaSel: null,   // filial aberta no detalhe da Lista
  cameraCtrl: null,
  compartilhado: null, // texto vindo do "Compartilhar" (só em memória)
};

// Lojas com "localização aproximada" (coordenada pelo CEP): carregadas uma vez; sem o SQL 014, fica vazio.
let lojasAprox = new Set();
const lojasAproxPronto = api.lojasAproximadas().then((s) => { lojasAprox = s; }).catch(() => {});

const ICONE = {
  pin: '<svg class="i" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  rota: '<svg class="i" viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>',
  hist: '<svg class="i" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  voltar: '<svg class="i" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  coroa: '<svg class="i coroa" viewBox="0 0 24 24"><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5L3 8z"/></svg>',
  gps: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg>',
  mais: '<svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  menos: '<svg class="i" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  ok: '<svg class="i" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  relogio: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  desce: '<svg class="i" viewBox="0 0 24 24"><path d="M4 7l6 6 4-4 6 6"/><path d="M20 10v5h-5"/></svg>',
  loja: '<svg class="i" viewBox="0 0 24 24"><path d="M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6"/></svg>',
  lanterna: '<svg class="i" viewBox="0 0 24 24"><path d="M7 2h10v4l-3 4v11a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10L7 6z"/><path d="M7 6h10M12 13v2"/></svg>',
  camera: '<svg class="i" viewBox="0 0 24 24"><path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.5"/></svg>',
  teclado: '<svg class="i" viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M7 14h10"/></svg>',
  colar: '<svg class="i" viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M8.5 10h7M8.5 14h7"/></svg>',
};

// ---------------------------------------------------------------- roteador
function irPara(hash) {
  if (location.hash !== hash) location.hash = hash;
  else render();
}

const ABA_DA_ROTA = { inicio: 'inicio', quedas: 'inicio', loja: 'inicio', busca: 'busca', produto: 'busca', historico: 'busca', lista: 'lista', escanear: 'escanear' };

function render() {
  const [rota = 'inicio', a, b] = location.hash.replace(/^#\/?/, '').split('/');
  estado.mapa?.remover();
  estado.mapa = null;
  estado.cameraCtrl?.abort();
  estado.cameraCtrl = null;
  atualizarCabecalho(rota);
  window.scrollTo(0, 0);
  switch (rota) {
    case 'local': return telaLocal();
    case 'quedas': return telaQuedas();
    case 'busca': return telaBusca();
    case 'produto': return telaRanking(decodeURIComponent(a));
    case 'historico': return telaHistorico(decodeURIComponent(a), decodeURIComponent(b));
    case 'loja': return telaLoja(decodeURIComponent(a));
    case 'lista': return telaLista();
    case 'escanear': return telaEscanear();
    default: return telaInicio();
  }
}

function atualizarCabecalho(rota) {
  const l = estado.local;
  // "Ceilândia Sul · 10 km": o toque abre o seletor rápido de raio e região
  $('#loc-txt').textContent = `${l.rotulo.split(',')[0]} · ${l.raio} km`;
  $('#loc-btn').setAttribute('aria-label', `Local: ${l.rotulo}, raio de ${l.raio} km. Trocar raio ou região`);
  $('#form-busca').hidden = !['inicio', 'busca', ''].includes(rota);
  $('#demo').hidden = !api.modoDemo;
  const aba = ABA_DA_ROTA[rota] ?? (rota === 'local' ? null : 'inicio');
  document.querySelectorAll('.abas a').forEach((el) => {
    if (el.dataset.aba === aba) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  atualizarContador();
}

function atualizarContador() {
  const n = L.contar(estado.lista);
  const el = $('#cont-lista');
  el.hidden = n === 0;
  el.textContent = n > 99 ? '99+' : String(n);
  $('.abas a[data-aba="lista"]').setAttribute('aria-label', n ? `Lista, ${n} ${n === 1 ? 'item' : 'itens'}` : 'Lista');
}

let toastTimer;
function avisar(texto) {
  const t = $('#toast');
  t.textContent = texto;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

function mensagem(titulo, texto = '', classe = '') {
  return `<div class="vazio ${classe}"><p class="vazio-t">${esc(titulo)}</p>${texto ? `<p>${esc(texto)}</p>` : ''}</div>`;
}

function erroNaTela(e, tentarDeNovo) {
  tela.innerHTML = mensagem('Algo deu errado', e?.message ?? 'Tente de novo.', 'erro') +
    '<div class="centro"><button class="btn" id="denovo">Tentar de novo</button></div>';
  $('#denovo').onclick = tentarDeNovo;
}

function guardarLista(nova) {
  estado.lista = nova;
  L.salvar(nova);
  atualizarContador();
}

function adicionarProdutoNaLista(p) {
  guardarLista(L.adicionarProduto(estado.lista, { produto_id: p.produto_id ?? p.id, nome: p.nome, imagem_url: p.imagem_url ?? null }));
  avisar(`${p.nome} na lista`);
}

const chaveLocal = () => `${estado.local.lat},${estado.local.lng},${estado.local.raio}`;

// ---------------------------------------------------------------- Início
function telaInicio() {
  campoBusca.value = estado.q;
  const chips = rec.chipsBuscaRapida(rec.carregar(), CHIPS_INICIO);
  tela.innerHTML = `
    <section class="secao">
      <h2 class="secao-t">Busca rápida</h2>
      <div class="atalhos" role="list" aria-label="Busca rápida">
        ${chips.map((c, i) => `<button class="chip${c.recente ? ' chip-recente' : ''}" role="listitem" data-chip="${i}"${c.recente ? ' title="Busca recente"' : ''}>${c.recente ? ICONE.relogio : ''}${esc(c.rotulo)}</button>`).join('')}
      </div>
    </section>
    <section class="secao">
      <div class="secao-cab"><h2 class="secao-t">Quedas reais perto de você</h2><a class="secao-mais" id="ver-quedas" href="#/quedas" hidden>Ver todas</a></div>
      <p class="secao-sub">Preço de hoje contra a média dos últimos 30 dias na mesma loja.</p>
      <div id="quedas-inicio"><div class="carregando">Procurando quedas…</div></div>
    </section>
    <section class="secao">
      <div class="secao-cab"><h2 class="secao-t">Mercados por perto</h2><span class="secao-conta num" id="n-mercados"></span></div>
      <div class="mapbox">
        <p class="pulso num" id="pulso" hidden></p>
        <div class="mapa mapa-mini" id="mapa-inicio" role="region" aria-label="Mapa dos mercados no raio"></div>
        <ul class="mercados" id="mercados"><li class="carregando">Carregando mercados…</li></ul>
      </div>
    </section>`;

  $('.atalhos').onclick = (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    const chip = chips[Number(b.dataset.chip)];
    estado.resultados = [];
    if (chip.departamento) {
      estado.categoria = chip;
    } else {
      estado.categoria = null;
      estado.q = chip.q;
      sessionStorage.setItem('cestou.q', estado.q);
    }
    irPara('#/busca');
  };

  const dados = dadosInicio();
  // Se der erro, a próxima visita ao Início tenta de novo
  const falhou = () => { if (estado.inicio === dados) estado.inicio = null; };

  dados.quedas.then((rows) => {
    const alvo = $('#quedas-inicio');
    if (!alvo) return;
    $('#ver-quedas').hidden = rows.length === 0;
    alvo.innerHTML = rows.length
      ? `<div class="dlista">${rows.slice(0, 3).map(linhaQueda).join('')}</div>`
      : mensagem('Nenhuma queda por enquanto', 'Precisamos de pelo menos dois preços da mesma loja para comparar com a média. As quedas aparecem conforme o robô volta às lojas.');
  }).catch((e) => {
    falhou();
    const alvo = $('#quedas-inicio');
    if (alvo) alvo.innerHTML = mensagem('Não deu para carregar as quedas', e.message, 'erro');
  });

  // Mapa fixo do raio com os pinos dos mercados (sem Leaflet, a lista segue sozinha)
  const mapa = criarMapa($('#mapa-inicio'), { compacto: true });
  estado.mapa = mapa;
  if (mapa) mapa.marcarLocal(estado.local, estado.local.raio);
  else $('#mapa-inicio').hidden = true;

  Promise.all([dados.lojas, lojasAproxPronto]).then(([rows]) => {
    const alvo = $('#mercados');
    if (!alvo) return;
    $('#n-mercados').textContent = `${rows.length} ${rows.length === 1 ? 'mercado' : 'mercados'} no raio`;
    const hoje = rows.reduce((s, m) => s + (m.precos_hoje ?? 0), 0);
    $('#pulso').hidden = hoje === 0;
    $('#pulso').textContent = `${hoje.toLocaleString('pt-BR')} ${hoje === 1 ? 'preço atualizado' : 'preços atualizados'} hoje no seu raio`;
    if (estado.mapa === mapa) mapa?.mostrarLojas(rows.map((m) => ({ nome: m.loja, lat: m.lat, lng: m.lng, rede: { nome: m.rede } })));
    if (!rows.length) {
      alvo.innerHTML = `<li>${mensagem(`Nenhum mercado em ${estado.local.raio} km`, 'Aumente o raio para ver as lojas monitoradas mais longe.')}<div class="centro"><button class="btn" data-abrir-local>Mudar raio ou região</button></div></li>`;
      alvo.querySelector('[data-abrir-local]').onclick = abrirSeletorLocal;
      return;
    }
    let todos = false;
    const desenhar = () => {
      alvo.innerHTML = (todos ? rows : rows.slice(0, 3)).map(linhaMercado).join('') +
        (rows.length > 3 ? `<li class="mercados-mais"><button class="btn-texto" id="todos-mercados" aria-expanded="${todos}">${todos ? 'Mostrar menos' : `Ver os ${rows.length} mercados`}</button></li>` : '');
      const b = $('#todos-mercados');
      if (b) b.onclick = () => { todos = !todos; desenhar(); };
    };
    desenhar();
  }).catch((e) => {
    falhou();
    const alvo = $('#mercados');
    if (alvo) alvo.innerHTML = `<li>${mensagem('Não deu para carregar os mercados', e.message, 'erro')}</li>`;
  });
}

/** Quedas e mercados do local/raio atual: buscados uma vez e reaproveitados pelo Início e pela tela Quedas. */
function dadosInicio() {
  const chave = chaveLocal();
  if (estado.inicio?.chave !== chave) {
    estado.inicio = { chave, quedas: api.quedas(estado.local), lojas: api.lojasPerto(estado.local) };
  }
  return estado.inicio;
}

/** Linha compacta de queda: preço antigo riscado, pílula da queda, preço, R$/kg, mercado, distância e frescor. */
function linhaQueda(q) {
  const ref = f.precoRef(q.preco_ref, q.un_ref);
  const idade = f.idade(q.horas_desde);
  const frescor = idade.velho ? 'velho' : Number(q.horas_desde) < 24 ? 'fresco' : '';
  return `<a class="drow" href="#/produto/${encodeURIComponent(q.produto_id)}">
    ${miniatura(q.imagem_url, 'drow-img')}
    <span class="drow-info">
      <span class="drow-nome">${esc(q.nome)}</span>
      <span class="drow-meta">${esc(q.loja)}</span>
      <span class="drow-meta num">${esc(f.distancia(q.distancia_km))}${idade.texto ? ` <span class="relogio ${frescor}">${ICONE.relogio}${esc(idade.texto.replace('visto há ', 'há '))}</span>` : ''}</span>
    </span>
    <span class="drow-preco num">
      <span class="pilula-queda" aria-label="queda de ${esc(f.textoQueda(q.queda_pct).slice(1))}">${ICONE.desce}${esc(f.textoQueda(q.queda_pct))}</span>
      ${etiqueta(q.preco, 'etq-amarela etq-mini')}
      <s class="drow-de" aria-label="média de 30 dias: ${esc(f.moeda(q.media))}">de ${esc(f.moeda(q.media))}</s>
      ${ref ? `<span class="ref">${esc(ref)}</span>` : ''}
    </span>
  </a>`;
}

// ---------------------------------------------------------------- Quedas (todas do raio)
function telaQuedas() {
  tela.innerHTML = `<a class="voltar" href="#/inicio">${ICONE.voltar} Início</a>
    <section class="secao">
      <h1 class="secao-t">Quedas reais perto de você</h1>
      <p class="secao-sub">Até ${estado.local.raio} km de ${esc(estado.local.rotulo)}. Preço de hoje contra a média dos últimos 30 dias na mesma loja.</p>
      <div id="quedas-todas"><div class="carregando">Procurando quedas…</div></div>
    </section>`;
  const dados = dadosInicio();
  dados.quedas.then((rows) => {
    const alvo = $('#quedas-todas');
    if (!alvo) return;
    alvo.innerHTML = rows.length
      ? `<div class="dlista">${rows.map(linhaQueda).join('')}</div>`
      : mensagem('Nenhuma queda por enquanto', 'As quedas aparecem conforme o robô volta às lojas.');
  }).catch((e) => {
    if (estado.inicio === dados) estado.inicio = null;
    const alvo = $('#quedas-todas');
    if (alvo) alvo.innerHTML = mensagem('Não deu para carregar as quedas', e.message, 'erro');
  });
}

// ---------------------------------------------------------------- Raio e região (toque no local do topo)
/** Troca local/raio e refaz tudo o que dependia do anterior. */
function trocarLocal(novo) {
  estado.local = novo;
  loc.salvar(novo);
  estado.ranking.clear();
  estado.resultados = [];
  estado.inicio = null;
}

function abrirSeletorLocal() {
  const folha = $('#folha-local');
  const l = estado.local;
  folha.innerHTML = `
    <div class="folha-cab">
      <h2 class="titulo2" id="folha-local-t">Raio e região</h2>
      <button class="item-x" data-fechar aria-label="Fechar">${ICONE.x}</button>
    </div>
    <p class="sub">Toque para trocar. Fica salvo só neste aparelho.</p>
    <h3 class="folha-t">Raio de busca</h3>
    <div class="raios-rapidos">
      ${loc.RAIOS.map((r) => `<button data-raio="${r}" aria-pressed="${r === l.raio}"><b class="num">${r}</b> km</button>`).join('')}
    </div>
    <h3 class="folha-t">Região</h3>
    <div class="prontos">
      ${LOCAIS_PRONTOS.map((p, i) => `<button class="pronto" data-p="${i}" aria-pressed="${p.lat === l.lat && p.lng === l.lng}">${ICONE.pin}<span><b>${esc(p.rotulo)}</b><small>${p.raio} km</small></span></button>`).join('')}
    </div>
    <button class="btn" data-outro>${ICONE.gps} Alterar CEP ou usar minha localização</button>`;
  const fechar = () => folha.close();
  folha.onclick = (e) => {
    if (e.target === folha || e.target.closest('[data-fechar]')) return fechar(); // toque fora da folha também fecha
    const r = e.target.closest('[data-raio]');
    const p = e.target.closest('[data-p]');
    if (r) {
      trocarLocal({ ...estado.local, raio: Number(r.dataset.raio) });
    } else if (p) {
      trocarLocal({ ...LOCAIS_PRONTOS[Number(p.dataset.p)] });
    } else if (e.target.closest('[data-outro]')) {
      fechar();
      return irPara('#/local');
    } else {
      return;
    }
    fechar();
    render();
  };
  folha.showModal();
}

/** Botão Rota; loja com coordenada só pelo CEP ganha o aviso discreto "localização aproximada". */
function botaoRota(lat, lng, lojaId, classe = 'btn btn-mini btn-rota') {
  const botao = `<a class="${classe}" href="${f.urlRota(lat, lng)}" target="_blank" rel="noopener">${ICONE.rota} Rota</a>`;
  return lojasAprox.has(lojaId) ? `<span class="rota-col">${botao}<span class="aprox">localização aproximada</span></span>` : botao;
}

function linhaMercado(m) {
  const horas = m.atualizado_em ? (Date.now() - new Date(m.atualizado_em).getTime()) / 36e5 : null;
  const situacao = m.precos > 0
    ? `${m.precos} preço${m.precos > 1 ? 's' : ''}, ${f.idade(horas).texto.replace('visto', 'atualizado')}`
    : 'sem preços ainda';
  return `<li class="mercado${m.precos > 0 ? '' : ' sem-precos'}">
    <span class="mercado-ic" aria-hidden="true">${ICONE.loja}</span>
    <div class="mercado-info">
      <span class="mercado-nome">${esc(m.loja)}</span>
      <span class="mercado-meta"><b class="num">${esc(f.distancia(m.distancia_km))}</b> ${esc(situacao)}</span>
    </div>
    ${m.precos > 0
      ? `<a class="btn btn-mini" href="#/loja/${encodeURIComponent(m.loja_id)}">Ver ofertas</a>`
      : botaoRota(m.lat, m.lng, m.loja_id)}
  </li>`;
}

// ---------------------------------------------------------------- Local
function telaLocal() {
  const atual = estado.local;
  let escolhido = { ...atual };
  let raio = atual.raio ?? 10;

  tela.innerHTML = `
    <section class="card">
      <h1 class="titulo">Onde você está?</h1>
      <p class="sub">Mostramos os preços das filiais perto de você. Fica salvo só neste aparelho.</p>
      <div class="prontos" id="prontos">
        ${LOCAIS_PRONTOS.map((l, i) => `<button class="pronto" data-p="${i}">${ICONE.pin}<span><b>${esc(l.rotulo)}</b><small>${l.raio} km</small></span></button>`).join('')}
      </div>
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
      <button class="btn btn-cheio" id="confirmar">Ver preços</button>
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

  const marcarRaio = (r) => {
    raio = r;
    $('#raios').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', Number(c.dataset.r) === r));
    mapa?.mudarRaio(r);
  };
  const mostrar = (l) => {
    escolhido = l;
    mapa?.marcarLocal(l, raio);
    const nota = { cidade: ' (aproximado pela cidade: prefira o GPS)', bairro: ' (aproximado pelo bairro)' }[l.precisao] ?? '';
    msg.className = 'aviso ok';
    msg.textContent = `${l.rotulo}${nota}`;
  };
  mostrar(escolhido);

  $('#prontos').onclick = (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    const p = LOCAIS_PRONTOS[Number(b.dataset.p)];
    marcarRaio(p.raio);
    mostrar({ ...p });
  };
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
    if (b) marcarRaio(Number(b.dataset.r));
  };
  $('#confirmar').onclick = () => {
    const { raio: _r, ...semRaio } = escolhido;
    trocarLocal({ ...semRaio, raio });
    irPara('#/inicio');
  };
}

// ---------------------------------------------------------------- Buscar
function telaBusca() {
  campoBusca.value = estado.q;
  const cat = estado.categoria;
  tela.innerHTML = `
    <div class="barra">
      ${cat
        ? `<span class="filtro">${esc(cat.rotulo)}<button class="filtro-x" id="tirar-cat" aria-label="Tirar o filtro ${esc(cat.rotulo)}">${ICONE.x}</button></span>`
        : `<label class="interruptor"><input type="checkbox" id="fardos" ${estado.fardos ? 'checked' : ''}> Incluir fardos e caixas</label>`}
    </div>
    <div id="resultados"></div>`;
  if (cat) {
    $('#tirar-cat').onclick = () => { estado.categoria = null; estado.resultados = []; telaBusca(); };
  } else {
    $('#fardos').onchange = (e) => { estado.fardos = e.target.checked; buscarAgora(); };
  }
  $('#resultados').onclick = (e) => {
    // abriu um produto da busca digitada: vira busca recente no Início
    if (!estado.categoria && e.target.closest('a.prod')) rec.registrar(estado.q);
    cliqueAdicionar(e);
  };
  if (cat || estado.q.trim().length >= 2) {
    estado.resultados.length ? desenharResultados() : buscarAgora();
  } else {
    $('#resultados').innerHTML = mensagem('O que você vai comprar?', 'Digite um produto: "arroz 5kg", "café", "tomate", "óleo".');
    setTimeout(() => campoBusca.focus(), 50);
  }
}

let atraso;
campoBusca.addEventListener('input', () => {
  estado.q = campoBusca.value;
  estado.categoria = null;
  sessionStorage.setItem('cestou.q', estado.q);
  if (!location.hash.startsWith('#/busca')) irPara('#/busca');
  $('#resultados')?.classList.add('antigo'); // resultado da busca anterior não pode ser tocado
  clearTimeout(atraso);
  atraso = setTimeout(buscarAgora, 350);
});
$('#form-busca').addEventListener('submit', (e) => {
  e.preventDefault();
  rec.registrar(estado.q);
  clearTimeout(atraso);
  campoBusca.blur();
  estado.categoria = null;
  if (!location.hash.startsWith('#/busca')) irPara('#/busca');
  else buscarAgora();
});

async function buscarAgora() {
  const alvo = $('#resultados');
  if (!alvo) return;
  alvo.classList.remove('antigo');
  const q = estado.q.trim();
  const cat = estado.categoria;
  estado.buscaCtrl?.abort();
  if (!cat && q.length < 2) {
    estado.resultados = [];
    alvo.innerHTML = mensagem('O que você vai comprar?', 'Digite pelo menos 2 letras.');
    return;
  }
  const ctrl = (estado.buscaCtrl = new AbortController());
  alvo.innerHTML = '<div class="carregando" aria-label="Buscando">Buscando…</div>';
  try {
    const { lat, lng, raio } = estado.local;
    const rows = cat
      ? await api.buscarDepartamento({ departamento: cat.departamento, com: cat.com, sem: cat.sem, lat, lng, raio }, ctrl.signal)
      : await api.buscar({ q, lat, lng, raio, fardos: estado.fardos }, ctrl.signal);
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
    const oque = estado.categoria ? estado.categoria.rotulo : `"${estado.q.trim()}"`;
    alvo.innerHTML = mensagem(`Nada encontrado para ${oque}`, `Em até ${estado.local.raio} km. Tente outra palavra ou aumente o raio.`) +
      '<div class="centro"><a class="btn" href="#/local">Mudar local ou raio</a></div>';
    return;
  }
  alvo.innerHTML = `<ul class="lista">${rows.map((p) => {
    const cont = f.conteudo(p.conteudo_qtd, p.conteudo_un);
    const ref = f.precoRef(p.menor_preco_ref, p.un_ref);
    return linhaProduto(p, {
      meta: [p.marca, cont, p.por_peso ? 'preço por kg' : ''],
      preco: p.menor_preco != null
        ? `<span class="de">a partir de</span><span class="preco num">${f.moeda(p.menor_preco)}</span>${ref && !p.por_peso ? `<span class="ref num">${ref}</span>` : ''}`
        : '<span class="de">só no site</span>',
      rodape: `<span class="nlojas">${p.lojas} loja${p.lojas > 1 ? 's' : ''}</span>`,
    });
  }).join('')}</ul>`;
}

/** Linha de produto (busca e loja): o link abre o ranking; o botão "+" põe na lista. */
function linhaProduto(p, { meta, preco, rodape = '' }) {
  const id = p.produto_id;
  const naLista = estado.lista.some((it) => it.produto_id === id);
  return `<li class="prod-linha"><a class="prod" href="#/produto/${encodeURIComponent(id)}">
      ${miniatura(p.imagem_url, 'prod-img')}
      <div class="prod-info">
        <span class="prod-nome">${esc(p.nome)}</span>
        <span class="prod-meta">${meta.filter(Boolean).map(esc).join(', ')}</span>
        ${p.categoria ? `<span class="prod-cat">${esc(p.categoria)}</span>` : ''}
      </div>
      <div class="prod-preco">${preco}${rodape}</div></a>
    <button class="add ${naLista ? 'na-lista' : ''}" data-add="${esc(id)}" aria-label="Pôr ${esc(p.nome)} na lista">${naLista ? ICONE.ok : ICONE.mais}</button>
  </li>`;
}

function cliqueAdicionar(e) {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  const id = b.dataset.add;
  const p = estado.produtos.get(id);
  if (!p) return;
  adicionarProdutoNaLista(p);
  b.classList.add('na-lista');
  b.innerHTML = ICONE.ok;
}

// ---------------------------------------------------------------- Ranking por filial
async function telaRanking(produtoId) {
  estado.ordem = 'preco'; // todo produto abre pelo menor preço
  tela.innerHTML = `<button class="voltar" id="voltar">${ICONE.voltar} Voltar</button><div id="cab"></div><div id="rk"><div class="carregando">Carregando preços…</div></div>`;
  // Veio de dentro do app: volta para onde estava; aberto por link: vai para a busca
  $('#voltar').onclick = () => (sessionStorage.getItem('cestou.navegou') ? history.back() : irPara('#/busca'));
  try {
    let prod = estado.produtos.get(produtoId);
    const [rows, p2] = await Promise.all([
      estado.ranking.get(produtoId) ?? api.ranking({ produtoId, ...estado.local }),
      prod ? null : api.produto(produtoId),
      lojasAproxPronto,
    ]);
    prod = prod ?? (p2 ? { ...p2, produto_id: p2.id } : null);
    if (prod) estado.produtos.set(produtoId, prod);
    estado.ranking.set(produtoId, rows);
    if (!location.hash.startsWith(`#/produto/${encodeURIComponent(produtoId)}`)) return; // usuário saiu
    const cont = prod ? f.conteudo(prod.conteudo_qtd, prod.conteudo_un) : '';
    $('#cab').innerHTML = `<header class="cab-prod">
        ${miniatura(prod?.imagem_url, 'cab-img')}
        <div>
          <h1>${esc(prod?.nome ?? 'Produto')}</h1>
          <p>${[prod?.marca, cont, prod?.categoria].filter(Boolean).map(esc).join(', ')}</p>
        </div>
      </header>
      ${prod ? `<button class="btn btn-cheio" id="por-na-lista">${ICONE.mais} Pôr na lista</button>` : ''}
      <div class="seg" role="group" aria-label="Ordenar">
        <button data-o="preco" aria-pressed="${estado.ordem === 'preco'}">Menor preço</button>
        <button data-o="dist" aria-pressed="${estado.ordem === 'dist'}">Mais perto</button>
      </div>`;
    if (prod) $('#por-na-lista').onclick = () => adicionarProdutoNaLista(prod);
    $('#cab .seg').onclick = (e) => {
      const b = e.target.closest('[data-o]');
      if (!b) return;
      estado.ordem = b.dataset.o;
      $('#cab .seg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      desenharRanking(produtoId, rows);
    };
    $('#rk').onclick = (e) => cliqueRelato(e, produtoId);
    $('#rk').onsubmit = (e) => enviarRelato(e, produtoId);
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
        <span class="meta">${esc(f.distancia(r.distancia_km))}, <span class="${idade.velho ? 'velho' : 'fresco'}">${esc(idade.texto)}</span>, ${esc(f.ROTULO_FONTE[r.fonte] ?? r.fonte)}</span>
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
      ${r.so_site ? '' : botaoRota(r.lat, r.lng, r.loja_id)}
      ${r.so_site ? '' : `<button class="btn btn-mini" data-relato="${esc(r.loja_id)}">Preço diferente?</button>`}
    </div>
    <form class="relato" data-loja="${esc(r.loja_id)}" hidden>
      <label for="rel-${esc(r.loja_id)}">Quanto está na gôndola de ${esc(r.loja)}?</label>
      <div class="linha">
        <input id="rel-${esc(r.loja_id)}" name="preco" inputmode="decimal" placeholder="Ex.: 24,90" required autocomplete="off">
        <button class="btn btn-cheio-auto" type="submit">Enviar</button>
      </div>
      <p class="aviso">A equipe confere antes de mudar o preço no app.</p>
    </form>
  </li>`;
}

function cliqueRelato(e) {
  const b = e.target.closest('[data-relato]');
  if (!b) return;
  const form = b.closest('.oferta').querySelector('.relato');
  form.hidden = !form.hidden;
  if (!form.hidden) form.querySelector('input').focus();
}

async function enviarRelato(e, produtoId) {
  const form = e.target.closest('.relato');
  if (!form) return;
  e.preventDefault();
  const msg = form.querySelector('.aviso');
  const preco = Number(String(form.preco.value).replace(/\./g, '').replace(',', '.'));
  if (!(preco > 0)) {
    msg.className = 'aviso erro';
    msg.textContent = 'Digite o preço que está na etiqueta, ex.: 24,90.';
    return;
  }
  const botao = form.querySelector('button');
  botao.disabled = true;
  try {
    await api.reportarPreco({ lojaId: form.dataset.loja, produtoId, preco });
    msg.className = 'aviso ok';
    msg.textContent = `Relato enviado: ${f.moeda(preco)}. A equipe confere antes de mudar o preço no app.`;
    form.preco.disabled = true;
  } catch (err) {
    msg.className = 'aviso erro';
    msg.textContent = err.message;
    botao.disabled = false;
  }
}

// ---------------------------------------------------------------- Histórico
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
      <header class="cab-prod"><div><h1>${esc(prod?.nome ?? 'Produto')}</h1><p>${esc(loja?.nome ?? '')}, últimos 30 dias</p></div></header>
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

// ---------------------------------------------------------------- Loja (ofertas de uma filial)
async function telaLoja(lojaId) {
  tela.innerHTML = `<a class="voltar" href="#/inicio">${ICONE.voltar} Início</a><div id="cab-loja"></div>
    <form class="busca-loja" id="form-loja" role="search">
      <input id="q-loja" type="search" enterkeyhint="search" autocomplete="off" placeholder="Filtrar nesta loja" aria-label="Filtrar produtos nesta loja">
    </form>
    <div id="precos-loja"><div class="carregando">Carregando preços da loja…</div></div>`;
  let ctrl = null;
  const carregar = async (q) => {
    ctrl?.abort();
    ctrl = new AbortController();
    const alvo = $('#precos-loja');
    try {
      const rows = await api.precosDaLoja({ lojaId, q: q || null }, ctrl.signal);
      if (!$('#precos-loja')) return;
      rows.forEach((p) => estado.produtos.set(p.produto_id, { ...p, menor_preco: p.preco }));
      alvo.innerHTML = rows.length
        ? `<ul class="lista">${rows.map((p) => {
            const ref = f.precoRef(p.preco_ref, p.un_ref);
            const idade = f.idade(p.horas_desde);
            return linhaProduto(p, {
              meta: [p.marca, f.conteudo(p.conteudo_qtd, p.conteudo_un), p.por_peso ? 'preço por kg' : ''],
              preco: `<span class="preco num">${f.moeda(p.preco)}</span>${ref && !p.por_peso ? `<span class="ref num">${ref}</span>` : ''}`,
              rodape: `<span class="nlojas ${idade.velho ? 'velho' : ''}">${esc(idade.texto)}</span>${p.so_site ? '<span class="nlojas">só no site</span>' : ''}`,
            });
          }).join('')}</ul>`
        : mensagem(q ? `Nada com "${q}" nesta loja` : 'Esta loja ainda não tem preços', q ? 'Tente outra palavra.' : 'O robô coleta os preços ao longo do dia.');
    } catch (e) {
      if (e.name !== 'AbortError' && $('#precos-loja')) alvo.innerHTML = mensagem('Não deu para carregar a loja', e.message, 'erro');
    }
  };
  $('#precos-loja').onclick = cliqueAdicionar;
  let espera;
  $('#q-loja').addEventListener('input', (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => carregar(e.target.value.trim()), 350);
  });
  $('#form-loja').onsubmit = (e) => { e.preventDefault(); clearTimeout(espera); carregar($('#q-loja').value.trim()); };

  Promise.all([api.loja(lojaId), lojasAproxPronto]).then(([l]) => {
    const alvo = $('#cab-loja');
    if (!alvo || !l) return;
    const dist = l.lat != null ? f.distancia(loc.distKm(estado.local, l)) : '';
    alvo.innerHTML = `<header class="cab-loja">
        <h1>${esc(l.nome)}</h1>
        <p>${[l.endereco, dist ? `a ${dist}` : ''].filter(Boolean).map(esc).join(', ')}</p>
        ${l.lat != null ? botaoRota(l.lat, l.lng, l.id) : ''}
      </header>`;
  }).catch(() => {});
  carregar('');
}

// ---------------------------------------------------------------- Lista de compras
function telaLista() {
  tela.innerHTML = `
    <h1 class="titulo">Lista de compras</h1>
    <form id="form-item" class="linha">
      <input id="novo-item" autocomplete="off" enterkeyhint="done" placeholder="Adicionar item (ex.: arroz 5kg)" aria-label="Novo item da lista">
      <button class="btn btn-cheio-auto" type="submit">Adicionar</button>
    </form>
    <div class="chips rapidos" id="rapidos">
      ${ITENS_RAPIDOS.map((t) => `<button class="chip" data-termo="${esc(t)}">${ICONE.mais}${esc(t)}</button>`).join('')}
    </div>
    <ul class="itens" id="itens"></ul>
    <section id="comparativo" aria-live="polite"></section>`;

  $('#form-item').onsubmit = (e) => {
    e.preventDefault();
    const campo = $('#novo-item');
    const antes = estado.lista.length;
    guardarLista(L.adicionarTermo(estado.lista, campo.value));
    if (estado.lista.length !== antes || campo.value.trim().length >= 2) campo.value = '';
    desenharItens();
    compararDepois();
  };
  $('#rapidos').onclick = (e) => {
    const b = e.target.closest('[data-termo]');
    if (!b) return;
    guardarLista(L.adicionarTermo(estado.lista, b.dataset.termo));
    desenharItens();
    compararDepois();
  };
  $('#itens').onclick = (e) => {
    const b = e.target.closest('[data-acao]');
    if (!b) return;
    const chave = b.closest('[data-chave]').dataset.chave;
    const acao = b.dataset.acao;
    guardarLista(acao === 'remover' ? L.remover(estado.lista, chave) : L.mudarQtd(estado.lista, chave, acao === 'mais' ? 1 : -1));
    desenharItens();
    compararDepois();
  };
  desenharItens();
  compararAgora();
}

function rotuloItem(it) {
  return it.produto_id ? it.nome : it.termo;
}

function desenharItens() {
  const alvo = $('#itens');
  if (!alvo) return;
  alvo.innerHTML = estado.lista.map((it) => `
    <li class="item" data-chave="${esc(it.chave)}">
      ${it.produto_id ? miniatura(it.imagem_url, 'item-img') : `<span class="item-img termo" aria-hidden="true">${esc(it.termo.slice(0, 1).toUpperCase())}</span>`}
      <div class="item-info">
        <span class="item-nome">${esc(rotuloItem(it))}</span>
        <span class="item-dica">${it.produto_id ? 'este produto' : 'qualquer marca: o mais barato de cada loja'}</span>
      </div>
      <div class="qtd" role="group" aria-label="Quantidade de ${esc(rotuloItem(it))}">
        <button data-acao="menos" aria-label="Menos um" ${it.qtd <= 1 ? 'disabled' : ''}>${ICONE.menos}</button>
        <span class="num">${it.qtd}</span>
        <button data-acao="mais" aria-label="Mais um">${ICONE.mais}</button>
      </div>
      <button class="item-x" data-acao="remover" aria-label="Tirar ${esc(rotuloItem(it))} da lista">${ICONE.x}</button>
    </li>`).join('');
}

let comparaTimer;
let comparaCtrl;
function compararDepois() {
  clearTimeout(comparaTimer);
  $('#comparativo')?.classList.add('antigo');
  comparaTimer = setTimeout(compararAgora, 450);
}

async function compararAgora() {
  const alvo = $('#comparativo');
  if (!alvo) return;
  alvo.classList.remove('antigo');
  comparaCtrl?.abort();
  if (!estado.lista.length) {
    alvo.innerHTML = mensagem('Sua lista está vazia', 'Adicione itens aqui ou pelo "+" na busca. O Cestou soma a lista em cada mercado do raio e mostra onde sai mais barato.');
    return;
  }
  const ctrl = (comparaCtrl = new AbortController());
  if (!alvo.innerHTML.trim()) alvo.innerHTML = '<div class="carregando">Somando a lista em cada mercado…</div>';
  try {
    const linhas = await api.compararCesta({ itens: L.paraConsulta(estado.lista), ...estado.local }, ctrl.signal);
    await lojasAproxPronto;
    if (ctrl.signal.aborted || !$('#comparativo')) return;
    desenharComparativo(L.compararCesta(estado.lista, linhas));
  } catch (e) {
    if (e.name !== 'AbortError') alvo.innerHTML = mensagem('Não deu para comparar a lista', e.message, 'erro');
  }
}

function desenharComparativo(r) {
  const alvo = $('#comparativo');
  if (!r.vencedor) {
    alvo.innerHTML = mensagem(`Nenhum mercado em ${estado.local.raio} km tem estes itens`, 'Aumente o raio ou troque um item por um nome mais simples (ex.: "arroz" em vez de uma marca).') +
      '<div class="centro"><a class="btn" href="#/local">Mudar local ou raio</a></div>';
    return;
  }
  if (!r.lojas.some((l) => l.loja_id === estado.lojaSel)) estado.lojaSel = r.vencedor.loja_id;
  const v = r.vencedor;
  const nomesFaltando = (l) => l.faltando.map((i) => rotuloItem(estado.lista[i]));
  let economia;
  if (r.economia > 0) economia = `<p class="ganho-eco">Economia de <b class="num">${f.moeda(r.economia)}</b> em relação ao ${esc(r.segundo.loja)} (${f.moeda(r.segundo.total)}).</p>`;
  else if (r.economia === 0) economia = `<p class="ganho-eco">Empata com o ${esc(r.segundo.loja)}; este fica mais perto.</p>`;
  else if (r.segundo) economia = '<p class="ganho-eco">Os outros mercados não têm os mesmos itens, então o total não é comparável. Veja o detalhe de cada um abaixo.</p>';
  else economia = '<p class="ganho-eco">Só este mercado do raio tem itens da sua lista.</p>';

  alvo.innerHTML = `
    <div class="ganhador">
      <p class="ganho-rot">${r.completo ? 'Mais barato para a sua lista' : 'Mais barato com o que tem'}</p>
      <h2 class="ganho-loja">${esc(v.loja)}</h2>
      <div class="ganho-linha">
        ${etiqueta(v.total, 'etq-amarela etq-grande')}
        <span class="ganho-dist">${esc(f.distancia(v.distancia_km))}<br>${botaoRota(v.lat, v.lng, v.loja_id, '')}</span>
      </div>
      ${economia}
      ${v.faltando.length ? `<p class="ganho-falta">Falta aqui: ${nomesFaltando(v).map(esc).join(', ')}. Nenhum mercado do raio tem a lista inteira.</p>` : ''}
    </div>
    <h2 class="secao-t">Todos os mercados</h2>
    <ul class="placar" id="placar">
      ${r.lojas.map((l, n) => `
        <li><button class="placar-l" data-loja="${esc(l.loja_id)}" aria-pressed="${l.loja_id === estado.lojaSel}">
          <span class="placar-pos num">${n + 1}</span>
          <span class="placar-info"><span class="placar-nome">${esc(l.loja)}</span>
            <span class="placar-meta">${esc(f.distancia(l.distancia_km))}${l.faltando.length ? `, faltam ${l.faltando.length} de ${estado.lista.length}` : ', lista completa'}</span></span>
          <span class="placar-total num">${f.moeda(l.total)}</span>
        </button></li>`).join('')}
    </ul>
    <div id="detalhe"></div>`;
  $('#placar').onclick = (e) => {
    const b = e.target.closest('[data-loja]');
    if (!b) return;
    estado.lojaSel = b.dataset.loja;
    $('#placar').querySelectorAll('[data-loja]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    desenharDetalhe(r);
  };
  desenharDetalhe(r);
}

function desenharDetalhe(r) {
  const l = r.lojas.find((x) => x.loja_id === estado.lojaSel) ?? r.vencedor;
  $('#detalhe').innerHTML = `
    <section class="card detalhe">
      <h3 class="titulo2">Item a item em ${esc(l.loja)}</h3>
      <ul class="conta">
        ${estado.lista.map((it, i) => {
          const linha = l.itens[i];
          if (!linha) return `<li class="falta"><span class="conta-item">${esc(rotuloItem(it))}</span><span class="conta-aviso">sem preço nesta loja</span></li>`;
          const antigo = l.antigos.includes(i);
          return `<li>
            <span class="conta-item">${esc(rotuloItem(it))}${it.produto_id ? '' : `<small>${esc(linha.produto)}</small>`}</span>
            <span class="conta-calc num">${Number(linha.qtd)} × ${f.moeda(linha.preco)}</span>
            <b class="conta-sub num">${f.moeda(linha.subtotal)}</b>
            ${antigo ? `<span class="conta-aviso">${esc(f.idade(linha.horas_desde).texto)}: pode ter mudado</span>` : ''}
          </li>`;
        }).join('')}
      </ul>
      <p class="conta-total"><span>Total${l.faltando.length ? ` (sem ${l.faltando.length} ${l.faltando.length === 1 ? 'item' : 'itens'})` : ''}</span><b class="num">${f.moeda(l.total)}</b></p>
      <p class="rodape">Preço de cada item: o mais recente que temos de cada loja, até 15 dias. Confira na gôndola.</p>
    </section>`;
}

// ---------------------------------------------------------------- Escanear NFC-e
// Caminho 1: QR Code (câmera, foto ou a chave digitada) -> nota aberta na SEFAZ (a pessoa passa pela
// verificação) -> página detalhada compartilhada com o Cestou ou copiada (link com token) -> Edge Function
// ler-nfce. Caminho 2: texto da nota colado (conferência da equipe).
// O link, a chave, o texto e a foto ficam só na memória desta tela: não vão para URL, histórico nem armazenamento.
const MSG_FOTO = 'Não consegui ler. Tente outra foto mais de perto, ou digite a chave.';
const MSG_GO = 'Notas de Goiás ainda não são lidas pelo QR Code. Por enquanto, copie o texto da nota no site da SEFAZ-GO e cole no campo "Colar texto da nota".';

function telaEscanear() {
  const veioCompartilhado = !!estado.compartilhado;
  tela.innerHTML = `
    <section class="card" id="nfce-card">
      <h1 class="titulo">Escanear nota fiscal</h1>
      <p class="sub">Aponte para o QR Code do cupom (NFC-e do DF). Os preços que você pagou ajudam quem compra depois.</p>
      <div class="camera" id="camera">
        <video id="video" playsinline muted></video>
        <span class="mira" aria-hidden="true"></span>
        <button class="cam-btn cam-lanterna" id="lanterna" type="button" aria-pressed="false" aria-label="Lanterna" title="Lanterna" hidden>${ICONE.lanterna}</button>
        <button class="cam-btn cam-fechar" id="fechar-camera" type="button" aria-label="Fechar câmera" title="Fechar câmera" hidden>${ICONE.x}</button>
        <button class="btn btn-cheio cam-ligar" id="abrir-camera" type="button">${ICONE.camera} Ligar câmera</button>
      </div>
      <p class="aviso" id="qr-msg" role="status"></p>
      <div class="nfce-opcoes">
        <button class="btn" id="btn-foto" type="button">${ICONE.camera} Ler de uma foto</button>
        <button class="btn" id="btn-chave" type="button">${ICONE.teclado} Digitar a chave</button>
      </div>
      <input type="file" accept="image/*" id="arq-foto" hidden>
      <p class="dica-flash" id="dica-flash" hidden>Sem lanterna? Tire uma foto do QR com flash.</p>
      <button class="btn" id="btn-colar-link" type="button">${ICONE.colar} Colar link da nota</button>
      <div class="nfce-chave" id="painel-chave" hidden>
        <label for="txt-chave" class="titulo2">Chave de acesso</label>
        <p class="sub">Os 44 números embaixo do QR Code, em blocos de 4.</p>
        <textarea id="txt-chave" rows="2" inputmode="numeric" autocomplete="off" spellcheck="false" enterkeyhint="done" placeholder="5326 1106 0572 …"></textarea>
        <p class="chave-conta" id="chave-conta">0 de 44</p>
        <p class="aviso" id="chave-msg" role="status"></p>
      </div>
      <div id="nfce-passo"></div>
      <form id="form-nfce" class="nfce">
        <label for="txt-nfce" class="titulo2">Colar texto da nota</label>
        <p class="sub">O texto da nota copiado do site da SEFAZ (ou o link da nota detalhada).</p>
        <textarea id="txt-nfce" rows="3" autocomplete="off" spellcheck="false" placeholder="https://ww1.receita.fazenda.df.gov.br/…"></textarea>
        <button class="btn" type="submit">Ler nota</button>
      </form>
    </section>
    <section class="card">
      <h2 class="titulo2">Preço diferente na gôndola?</h2>
      <p class="sub">Busque o produto, escolha a loja e toque em "Preço diferente?". A equipe confere antes de mudar o preço no app.</p>
      <a class="btn" href="#/busca">Buscar produto</a>
    </section>`;

  const msg = $('#qr-msg');
  const aviso = (texto, tipo = '') => { msg.className = `aviso ${tipo}`.trim(); msg.textContent = texto; };
  const vivo = () => !!$('#nfce-card') && !!$('#camera');   // a tela ainda é esta (depois de um await)

  const focarTexto = () => { const t = $('#txt-nfce'); t.scrollIntoView({ block: 'center' }); t.focus(); };

  const passoSefaz = (c) => {
    $('#nfce-passo').innerHTML = `
      <div class="nfce-passo">
        <h2 class="titulo2">Abra a nota na SEFAZ</h2>
        <ol>
          <li>Toque em "Abrir nota na SEFAZ" e confirme que não é robô.</li>
          <li>Na nota, toque em "Visualizar NFC-e Detalhada".</li>
        </ol>
        <a class="btn btn-cheio" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Abrir nota na SEFAZ</a>
        <p class="nfce-dica">Depois de abrir a nota detalhada, toque em Compartilhar → Cestou, ou copie o link e volte aqui.</p>
        <button class="btn" type="button" data-colar>${ICONE.colar} Colar link da nota</button>
      </div>`;
    $('#nfce-passo [data-colar]').onclick = colarLink;
    aviso('');
    $('#nfce-passo').scrollIntoView({ block: 'nearest' });
  };

  const mostrarResumo = (r) => {
    const s = nfce.resumoLeitura(r);
    $('#nfce-card').innerHTML = `
      <div class="nfce-resumo">
        <span class="nfce-ok" aria-hidden="true">${ICONE.ok}</span>
        <h1 class="titulo">${esc(s.titulo)}</h1>
        ${r.loja ? `<p class="nfce-loja">${ICONE.loja} ${esc(r.loja)}</p>` : ''}
        <p class="sub">${esc(s.texto)}</p>
        ${r.loja_id ? `<a class="btn btn-cheio" href="#/loja/${encodeURIComponent(r.loja_id)}">Ver preços desta loja</a>` : ''}
        <button class="btn" id="outra-nota">Ler outra nota</button>
      </div>`;
    $('#outra-nota').onclick = () => render();
  };

  const ler = async (pedido) => {
    estado.cameraCtrl?.abort();
    $('#nfce-passo').innerHTML = '';
    aviso('Lendo a nota…');
    $('#form-nfce button').disabled = true;
    try {
      const r = await api.lerNfce(pedido);
      if ($('#nfce-card')) mostrarResumo(r);
    } catch (e) {
      if (!$('#qr-msg')) return;
      aviso(e.message, 'erro');
      $('#form-nfce button').disabled = false;
    }
  };

  // ---- chave digitada
  const campo = $('#txt-chave');
  const chaveMsg = (texto, tipo = '') => { const m = $('#chave-msg'); m.className = `aviso ${tipo}`.trim(); m.textContent = texto; };
  const conferirChave = () => {
    const dig = nfce.digitosChave(campo.value);
    const fmt = nfce.formatarChave(dig);
    if (campo.value !== fmt) campo.value = fmt;
    $('#chave-conta').textContent = `${dig.length} de 44`;
    $('#nfce-passo').innerHTML = '';
    if (dig.length < 44) { campo.removeAttribute('aria-invalid'); chaveMsg(''); return; }
    const v = nfce.validarChaveNfce(dig);
    if (!v.ok) { campo.setAttribute('aria-invalid', 'true'); chaveMsg(v.motivo, 'erro'); return; }
    campo.removeAttribute('aria-invalid');
    if (v.uf === 'GO') { chaveMsg(MSG_GO, 'erro'); return; }
    chaveMsg('Chave conferida.', 'ok');
    campo.blur();
    passoSefaz({ url: nfce.qrDaChave(v.chave) });
  };
  campo.oninput = conferirChave;
  campo.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); campo.blur(); } };   // 2 linhas só para caber, sem quebra
  const abrirChave = (valor) => {
    $('#painel-chave').hidden = false;
    $('#btn-chave').setAttribute('aria-expanded', 'true');
    if (valor != null) { campo.value = valor; conferirChave(); }
    if (valor == null || nfce.digitosChave(valor).length < 44) { campo.scrollIntoView({ block: 'center' }); campo.focus(); }
  };
  $('#btn-chave').setAttribute('aria-expanded', 'false');
  $('#btn-chave').onclick = () => { estado.cameraCtrl?.abort(); aviso(''); abrirChave(); };

  const processar = (entrada) => {
    const c = nfce.classificarEntrada(entrada);
    if (c.tipo === 'vazio') return aviso('Cole o link ou o texto da nota.', 'erro');
    if (c.tipo === 'detalhada') return ler({ link: c.link });
    if (c.tipo === 'texto') return ler({ texto: c.texto });
    if (c.tipo === 'chave') { aviso(''); return abrirChave(c.chave); }
    if (c.uf === 'GO') { aviso(MSG_GO, 'erro'); return focarTexto(); }
    passoSefaz(c);
  };
  // O que um QR Code trouxe: só link de nota segue (QR de outra coisa não vira "texto da nota")
  const processarQr = (texto) => {
    if (nfce.classificarEntrada(texto).tipo === 'texto') return aviso('Esse QR Code não é de nota fiscal. Aponte para o QR do cupom.', 'erro');
    processar(texto);
  };

  $('#form-nfce').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#txt-nfce');
    const entrada = t.value;
    t.value = '';
    processar(entrada);
  };

  // ---- colar link com um toque (o link com token fica só na memória)
  async function colarLink() {
    let texto = null;
    try { texto = await navigator.clipboard.readText(); } catch { texto = null; }
    if (!vivo()) return;
    if (texto == null) { aviso('Toque e segure para colar.'); return focarTexto(); }
    const c = nfce.classificarEntrada(texto);
    if (c.tipo === 'vazio') return aviso('Não há nada copiado. Copie o link da nota detalhada na SEFAZ e toque de novo.', 'erro');
    if (c.tipo === 'texto') return aviso('O que está copiado não é o link da nota. Copie o endereço da nota detalhada na SEFAZ, ou cole o texto da nota no último campo.', 'erro');
    processar(texto);
  }
  $('#btn-colar-link').onclick = colarLink;

  // ---- foto (câmera do celular, com flash, ou galeria): lida só aqui
  const semLanterna = () => { $('#dica-flash').hidden = false; $('#btn-foto').classList.add('destaque'); };
  $('#btn-foto').onclick = () => { estado.cameraCtrl?.abort(); $('#arq-foto').click(); };
  $('#arq-foto').onchange = async (e) => {
    const arq = e.target.files?.[0];
    e.target.value = '';
    if (!arq) return;
    $('#nfce-passo').innerHTML = '';
    aviso('Lendo a foto…');
    try {
      const texto = await lerQrDeImagem(arq);
      if (!vivo()) return;
      if (!texto) return aviso(MSG_FOTO, 'erro');
      aviso('');
      processarQr(texto);
    } catch (err) {
      if (vivo()) aviso(err?.message || MSG_FOTO, 'erro');
    }
  };

  // ---- câmera ao vivo
  const btnLanterna = $('#lanterna');
  const camDesligada = () => {
    $('#camera').classList.remove('ligada');
    $('#abrir-camera').hidden = false;
    $('#fechar-camera').hidden = true;
    btnLanterna.hidden = true;
    btnLanterna.setAttribute('aria-pressed', 'false');
  };
  const ligarCamera = async () => {
    estado.cameraCtrl?.abort();
    const ctrl = (estado.cameraCtrl = new AbortController());
    $('#camera').classList.add('ligada');
    $('#abrir-camera').hidden = true;
    $('#fechar-camera').hidden = false;
    $('#nfce-passo').innerHTML = '';
    aviso('Procurando o QR Code…');
    $('#fechar-camera').onclick = () => ctrl.abort();
    const aoAbrir = ({ temLanterna, lanterna }) => {
      if (ctrl.signal.aborted || !vivo()) return;
      if (!temLanterna) return semLanterna();
      btnLanterna.hidden = false;
      btnLanterna.onclick = async () => {
        const ligar = btnLanterna.getAttribute('aria-pressed') !== 'true';
        try {
          await lanterna(ligar);
          btnLanterna.setAttribute('aria-pressed', String(ligar));
        } catch {
          btnLanterna.hidden = true;   // a câmera disse que tinha, mas recusou
          semLanterna();
        }
      };
    };
    try {
      const texto = await lerQr($('#video'), ctrl.signal, { aoAbrir });
      if (!vivo()) return;
      camDesligada();
      processarQr(texto);
    } catch (e) {
      if (!vivo()) return;
      camDesligada();
      if (e.name === 'AbortError') return aviso('');
      semLanterna();
      aviso(e.name === 'NotAllowedError'
        ? 'Sem permissão para a câmera. Libere nas configurações, ou leia de uma foto.'
        : 'Não deu para usar a câmera. Leia de uma foto ou digite a chave.', 'erro');
    }
  };
  $('#abrir-camera').onclick = ligarCamera;

  // Veio do "Compartilhar" do Android (Web Share Target): lê na hora
  if (veioCompartilhado) {
    const entrada = estado.compartilhado;
    estado.compartilhado = null;
    processar(entrada);
  }

  qrSuportado().then(async (ok) => {
    if (!vivo()) return;
    if (!ok) { $('#camera').hidden = true; return semLanterna(); }
    if (veioCompartilhado) return;
    // Câmera ao vivo já ao abrir a tela quando a permissão já foi dada (sem pedir de surpresa)
    const perm = await navigator.permissions?.query({ name: 'camera' }).catch(() => null);
    if (perm?.state === 'granted' && vivo() && !estado.cameraCtrl && !$('#nfce-passo').innerHTML) ligarCamera();
  });
}

/** Web Share Target: o service worker devolve o "Compartilhar" em #/compartilhado?title=…&text=…&url=… */
function receberCompartilhado() {
  const m = location.hash.match(/^#\/compartilhado\?([\s\S]*)$/);
  if (!m) return;
  // Tira o conteúdo (pode ter link com token) da barra de endereço e do histórico antes de qualquer coisa
  history.replaceState(null, '', `${location.pathname}#/escanear`);
  const p = new URLSearchParams(m[1]);
  const t = nfce.juntarCompartilhado({ title: p.get('title') ?? '', text: p.get('text') ?? '', url: p.get('url') ?? '' });
  if (t) estado.compartilhado = t;
}

// ---------------------------------------------------------------- início
$('#loc-btn').onclick = abrirSeletorLocal;
window.addEventListener('hashchange', () => { sessionStorage.setItem('cestou.navegou', '1'); receberCompartilhado(); render(); });
// App foi para o fundo (ex.: a pessoa abriu a SEFAZ): desliga câmera e lanterna
document.addEventListener('visibilitychange', () => { if (document.hidden) estado.cameraCtrl?.abort(); });
window.addEventListener('storage', (e) => { // lista mudou em outra aba
  if (e.key === L.CHAVE) { estado.lista = L.carregar(); atualizarContador(); }
});
receberCompartilhado();
render();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[sw]', e));
}
