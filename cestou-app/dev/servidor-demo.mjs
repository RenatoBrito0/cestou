// Servidor de demonstração: serve o app e responde as mesmas RPCs do Supabase
// (/rest/v1/rpc/cestou_*) com um Postgres embutido (PGlite) rodando os SQL
// reais do robô (001, 003, 004, 005, 007-012) + dados FICTÍCIOS. Também responde a Edge Function ler-nfce.
//   npm run demo   ->  http://localhost:5173
// Não use em produção: é só para ver as telas sem ter o Supabase pronto.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroRegistro, processar } from '../../supabase/functions/ler-nfce/ler.ts';
import { criarBanco } from './banco.mjs';

const RAIZ = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORTA = Number(process.env.PORTA ?? 5173);

const db = await criarBanco({ semear });
// Uma loja fictícia com coordenada só pelo CEP, para ver o aviso "localização aproximada" no demo
await db.query(`update lojas set coord_origem = 'geocoder-cep' where nome = 'Primor Ceilândia (demo)'`);
console.log('[demo] banco pronto (dados fictícios)');

// ------------------------------------------------------------------ dados fictícios
async function semear(db) {
  const q = (s, p) => db.query(s, p).then((r) => r.rows);
  const redes = {};
  for (const [slug, nome, plat] of [
    ['atacadao', 'Atacadão', 'json'], ['super-adega', 'Super Adega', 'json'],
    ['supercei', 'Supercei', 'manual'], ['primor', 'Primor', 'manual'], ['sao-jorge', 'São Jorge', 'manual'],
  ]) redes[slug] = (await q(`insert into redes (slug, nome, plataforma) values ($1,$2,$3) returning id`, [slug, nome, plat]))[0].id;

  // Coordenadas aproximadas dos bairros, lojas inventadas.
  const lojas = {};
  for (const [k, rede, nome, lat, lng] of [
    ['atac-cei', 'atacadao', 'Atacadão Ceilândia (demo)', -15.8065, -48.1290],
    ['atac-tag', 'atacadao', 'Atacadão Taguatinga (demo)', -15.8330, -48.0520],
    ['atac-al', 'atacadao', 'Atacadão Águas Lindas (demo)', -15.7560, -48.2770],
    ['sa-tagn', 'super-adega', 'Super Adega Taguatinga Norte (demo)', -15.8100, -48.0610],
    ['sa-ac', 'super-adega', 'Super Adega Águas Claras (demo)', -15.8395, -48.0230],
    ['sa-site', 'super-adega', 'Super Adega · loja online (demo)', -15.8200, -48.0700],
    ['sc-cei', 'supercei', 'Supercei Ceilândia Sul (demo)', -15.8300, -48.1110],
    ['pr-cei', 'primor', 'Primor Ceilândia (demo)', -15.8150, -48.1000],
    ['sj-al', 'sao-jorge', 'São Jorge Águas Lindas (demo)', -15.7650, -48.2850],
  ]) {
    lojas[k] = (await q(`insert into lojas (rede_id, id_externo_loja, nome, endereco, lat, lng) values ($1,$2,$3,'Endereço fictício',$4,$5) returning id`,
      [redes[rede], k, nome, lat, lng]))[0].id;
  }

  // produto: [id, nome, qtd, un, porPeso, preçoBase]
  const produtos = [
    ['arroz-camil-5', 'Arroz Tipo 1 Camil 5kg', 5, 'kg', false, 27.9],
    ['arroz-tj-5', 'Arroz Tipo 1 Tio João 5kg', 5, 'kg', false, 29.5],
    ['arroz-camil-1', 'Arroz Tipo 1 Camil 1kg', 1, 'kg', false, 6.49],
    ['feijao-kicaldo', 'Feijão Carioca Kicaldo 1kg', 1, 'kg', false, 7.99],
    ['cafe-pilao-500', 'Café Torrado e Moído Pilão 500g', 0.5, 'kg', false, 18.9],
    ['oleo-soya', 'Óleo de Soja Soya 900ml', 0.9, 'l', false, 7.49],
    ['acucar-uniao-5', 'Açúcar Cristal União 5kg', 5, 'kg', false, 22.9],
    ['leite-italac', 'Leite UHT Integral Italac 1L', 1, 'l', false, 4.99],
    ['ovos-30', 'Ovos Brancos Grandes 30 Unidades', 30, 'un', false, 19.9],
    ['tomate', 'Tomate Italiano Kg', 1, 'kg', true, 7.49],
    ['banana', 'Banana Prata Kg', 1, 'kg', true, 5.99],
    ['cerveja-fardo', 'Cerveja Lata Fardo 12x350ml', 4.2, 'l', false, 39.9],
    ['detergente-ype', 'Detergente Líquido Ypê Neutro 500ml', 0.5, 'l', false, 2.49],
    ['papel-neve', 'Papel Higiênico Folha Dupla Neve 12 Rolos', 12, 'un', false, 21.9],
    ['frango-sadia', 'Frango Congelado Sadia Kg', 1, 'kg', true, 11.9],
    ['manteiga-aviacao', 'Manteiga com Sal Aviação 200g', 0.2, 'kg', false, 13.9],
    ['macarrao-renata', 'Macarrão Espaguete Renata 500g', 0.5, 'kg', false, 4.29],
  ];
  // departamento, como o robô grava pela prateleira oficial (hortifrúti e cerveja ficam sem: fora da cesta)
  const CATEGORIA = { arroz: 'Grãos', feijao: 'Grãos', cafe: 'Mercearia', oleo: 'Mercearia', acucar: 'Mercearia', macarrao: 'Mercearia',
    leite: 'Laticínios', manteiga: 'Laticínios', ovos: 'Hortifrúti', frango: 'Carnes e Frios', detergente: 'Limpeza', papel: 'Higiene' };

  const dia = 86400e3;
  const agora = Date.now();
  let semente = 7;
  const aleat = () => ((semente = (semente * 9301 + 49297) % 233280) / 233280);
  const r2 = (v) => Math.round(v * 100) / 100;

  // Lojas com coleta do "site" passam pela função real do robô (quarentena, upsert, histórico).
  const fatores = { 'atac-cei': 0.96, 'atac-tag': 0.97, 'atac-al': 0.95, 'sa-tagn': 1.0, 'sa-ac': 1.02, 'sa-site': 0.9 };
  for (const [k, fator] of Object.entries(fatores)) {
    const rede = k.startsWith('atac') ? redes.atacadao : redes['super-adega'];
    const itens = produtos.map(([id, nome, qtd, un, porPeso, base]) => {
      const preco = r2(base * fator * (0.97 + aleat() * 0.08));
      const ehAtac = k.startsWith('atac') && !porPeso && aleat() > 0.35;
      return {
        id_externo_produto: id, sku: null, gtin: null, codigo_interno: `CST-DEMO-${id.toUpperCase()}`,
        nome, marca: null, categoria: CATEGORIA[id.split('-')[0]] ?? null, unidade: porPeso ? 'KG' : 'UN', por_peso: porPeso,
        conteudo_qtd: qtd, conteudo_un: un, preco,
        preco_lista: null,
        preco_atacado: ehAtac ? r2(preco * 0.95) : null, qtd_min_atacado: ehAtac ? 6 : null,
        limite_maximo_unidades: k.startsWith('sa') && aleat() > 0.6 ? 12 : null,
        disponivel: true, url: null,
        promo_ate: k.startsWith('sa') && aleat() > 0.7 ? new Date(agora + 3 * dia).toISOString() : null,
        so_site: k === 'sa-site',
      };
    });
    await q(`select * from cestou_registrar_coleta($1, $2::uuid[], $3::jsonb)`, [rede, [lojas[k]], JSON.stringify(itens)]);
  }

  // Histórico de 40 dias: algumas mudanças por loja/produto, datas espalhadas.
  const precos = await q(`select loja_id, produto_id, preco_atual from precos where fonte = 'site'`);
  for (const p of precos) {
    const atual = Number(p.preco_atual);
    await q(`delete from historico_precos where loja_id = $1 and produto_id = $2`, [p.loja_id, p.produto_id]);
    const n = 2 + Math.floor(aleat() * 4);
    let ant = null;
    for (let i = n; i >= 0; i--) {
      const v = i === 0 ? atual : r2(atual * (0.9 + aleat() * 0.2));
      const quando = new Date(agora - (i === 0 ? aleat() * 2 * dia : (i * 40 * dia) / n));
      await q(`insert into historico_precos (loja_id, produto_id, fonte, preco_antigo, preco_novo, registrado_em) values ($1,$2,'site',$3,$4,$5)`,
        [p.loja_id, p.produto_id, ant, v, quando.toISOString()]);
      ant = v;
    }
    // "visto há Xh" variado; um deles bem velho para mostrar o aviso de desatualizado
    const horas = aleat() < 0.08 ? 60 + aleat() * 40 : aleat() * 20;
    await q(`update precos set coletado_em = now() - make_interval(secs => $3) where loja_id = $1 and produto_id = $2 and fonte = 'site'`,
      [p.loja_id, p.produto_id, Math.round(horas * 3600)]);
  }

  // Regionais: preço anotado na loja (passa pelo trigger real de precos_manuais).
  const manuais = [
    ['sc-cei', 'Arroz Tipo 1 Camil 5kg', 26.49], ['sc-cei', 'Tomate Italiano Kg', 6.49], ['sc-cei', 'Banana Prata Kg', 4.99],
    ['pr-cei', 'Arroz Tipo 1 Camil 5kg', 27.99], ['pr-cei', 'Feijão Carioca Kicaldo 1kg', 7.49], ['pr-cei', 'Tomate Italiano Kg', 6.99],
    ['sj-al', 'Arroz Tipo 1 Camil 5kg', 25.99], ['sj-al', 'Óleo de Soja Soya 900ml', 6.99], ['sj-al', 'Banana Prata Kg', 4.79],
  ];
  for (const [k, nome, preco] of manuais) {
    const [{ id }] = await q(`select id from produtos where nome = $1`, [nome]);
    await q(`insert into precos (loja_id, produto_id, fonte, preco_atual, coletado_em) values ($1,$2,'manual',$3, now() - interval '5 hours')`,
      [lojas[k], id, preco]);
  }
}

// ------------------------------------------------------------------ PostgREST mínimo
const RPCS = new Set(['cestou_buscar', 'cestou_ranking', 'cestou_historico', 'cestou_buscar_departamento', 'cestou_lojas_perto',
  'cestou_quedas', 'cestou_loja_precos', 'cestou_comparar_cesta', 'cestou_reportar_preco']);
const TABELAS = { produtos: ['id', 'nome', 'marca', 'conteudo_qtd', 'conteudo_un', 'por_peso', 'imagem_url', 'categoria'], lojas: ['id', 'nome', 'endereco', 'lat', 'lng'] };

// PostgREST devolve numeric como número JSON; o PGlite devolve como texto.
const NUMERIC = 1700;
function comoPostgrest(res) {
  const nums = res.fields.filter((f) => f.dataTypeID === NUMERIC).map((f) => f.name);
  return res.rows.map((r) => {
    for (const k of nums) if (r[k] != null) r[k] = Number(r[k]);
    return r;
  });
}

async function rpc(fn, args) {
  if (!RPCS.has(fn)) return [404, { message: 'função desconhecida' }];
  const nomes = Object.keys(args);
  if (!nomes.every((k) => /^p_[a-z_]+$/.test(k))) return [400, { message: 'argumento inválido' }];
  // jsonb/array vão como texto JSON (PGlite não converte objeto JS sozinho)
  const valor = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : Array.isArray(v) && typeof v[0] === 'object' ? JSON.stringify(v) : v);
  const sql = `select * from ${fn}(${nomes.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
  try {
    const res = await db.query(sql, nomes.map((k) => valor(args[k])));
    // função que devolve jsonb (PostgREST devolve o valor direto, não uma linha)
    if (res.fields.length === 1 && res.fields[0].name === fn) return [200, res.rows[0][fn]];
    return [200, comoPostgrest(res)];
  } catch (e) {
    return [400, { code: e.code, message: e.message }];
  }
}

async function tabela(nome, params) {
  const cols = TABELAS[nome];
  const id = params.get('id')?.replace(/^eq\./, '');
  // Lojas com localização aproximada: /lojas?select=id&coord_origem=eq.geocoder-cep
  const origem = params.get('coord_origem')?.replace(/^eq\./, '');
  if (nome === 'lojas' && origem) {
    const res = await db.query('select id from lojas where ativa and coord_origem = $1', [origem]);
    return [200, res.rows];
  }
  // Pinos do mapa: /lojas?select=id,nome,lat,lng,rede:redes(nome)&lat=not.is.null&lng=not.is.null&order=nome
  if (nome === 'lojas' && !id) {
    const res = await db.query(`
      select l.id, l.nome, l.lat, l.lng, json_build_object('nome', r.nome) as rede
        from lojas l join redes r on r.id = l.rede_id
       where l.ativa and l.lat is not null and l.lng is not null
       order by l.nome`);
    return [200, comoPostgrest(res)];
  }
  if (!cols || !id) return [400, { message: 'consulta não suportada no demo' }];
  const sel = (params.get('select') ?? '').split(',').filter((c) => cols.includes(c));
  const res = await db.query(`select ${(sel.length ? sel : cols).join(', ')} from ${nome} where id::text = $1`, [id]);
  return [200, comoPostgrest(res)];
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const enviar = (status, corpo, tipo = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': tipo, 'Cache-Control': 'no-store' });
    res.end(typeof corpo === 'string' || Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo));
  };
  try {
    const m = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (m && req.method === 'POST') {
      let corpo = '';
      for await (const c of req) corpo += c;
      const [s, j] = await rpc(m[1], JSON.parse(corpo || '{}'));
      return enviar(s, j);
    }
    // Edge Function ler-nfce com o mesmo núcleo do Supabase (a SEFAZ é a real; o banco é o PGlite)
    if (url.pathname === '/functions/v1/ler-nfce' && req.method === 'POST') {
      let corpo = '';
      for await (const c of req) corpo += c;
      const registrar = async (nota, verificada, dispositivo) => {
        try {
          return (await db.query('select cestou_registrar_nfce($1::jsonb, $2, $3) as r', [JSON.stringify(nota), verificada, dispositivo])).rows[0].r;
        } catch (e) {
          throw e.code === 'P0001' ? new ErroRegistro(e.message) : e; // raise exception do 012
        }
      };
      const [s, j] = await processar(JSON.parse(corpo || '{}'), fetch, registrar);
      return enviar(s, j);
    }
    // "Compartilhar" sem service worker (http://localhost): mesmo redirecionamento que o sw.js faz
    if (url.pathname === '/compartilhar' && req.method === 'POST') {
      let corpo = '';
      for await (const c of req) corpo += c;
      const d = new URLSearchParams(corpo);
      const q = new URLSearchParams();
      for (const k of ['title', 'text', 'url']) if (d.get(k)) q.set(k, d.get(k));
      res.writeHead(303, { Location: `/#/compartilhado?${q}` });
      return res.end();
    }
    const t = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (t && req.method === 'GET') {
      const [s, j] = await tabela(t[1], url.searchParams);
      return enviar(s, j);
    }
    const caminho = normalize(join(RAIZ, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!caminho.startsWith(RAIZ) || caminho.includes(`${RAIZ}\\dev`) || caminho.includes(`${RAIZ}/dev`)) return enviar(404, 'não encontrado', 'text/plain');
    enviar(200, await readFile(caminho), TIPOS[extname(caminho)] ?? 'application/octet-stream');
  } catch (e) {
    enviar(e.code === 'ENOENT' ? 404 : 500, e.code === 'ENOENT' ? 'não encontrado' : String(e), 'text/plain; charset=utf-8');
  }
}).listen(PORTA, () => console.log(`[demo] abra http://localhost:${PORTA}`));
