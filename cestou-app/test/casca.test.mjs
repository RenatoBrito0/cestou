// "Build" do app estático: tudo o que a página carrega existe e está na casca do service worker
// (senão o PWA abre quebrado sem internet).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const raiz = new URL('../', import.meta.url);
const ler = (p) => readFileSync(new URL(p, raiz), 'utf8');
const casca = [...ler('sw.js').matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

test('todo arquivo da casca existe', () => {
  for (const p of casca) assert.ok(existsSync(new URL(p, raiz)), p);
});

test('todo módulo em js/ está na casca, e todo import aponta para um arquivo que existe', () => {
  const modulos = readdirSync(new URL('js/', raiz)).filter((f) => f.endsWith('.js'));
  for (const m of modulos) {
    assert.ok(casca.includes(`js/${m}`), `js/${m} fora da casca do sw.js`);
    for (const [, alvo] of ler(`js/${m}`).matchAll(/from '\.\/([^']+)'/g)) {
      assert.ok(existsSync(new URL(`js/${alvo}`, raiz)), `${m} importa ${alvo}, que não existe`);
    }
  }
});

test('index.html: ids que o app.js usa existem', () => {
  const html = ler('index.html');
  const js = ler('js/app.js');
  const ids = new Set([...js.matchAll(/\$\('#([a-z-]+)'\)/g)].map((m) => m[1]));
  const doHtml = ['q', 'tela', 'form-busca', 'loc-btn', 'loc-txt', 'folha-local', 'demo', 'cont-lista', 'toast'];
  for (const id of doHtml) {
    assert.ok(ids.has(id) || js.includes(`'#${id}'`), `app.js não usa #${id}`);
    assert.ok(html.includes(`id="${id}"`), `index.html sem id="${id}"`);
  }
});
