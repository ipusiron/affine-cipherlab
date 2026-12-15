import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { read, load, core } from './load.js';

const html = read('index.html');
const { MESSAGES } = load('js/messages.js').AffineMessages;
const SCRIPTS = ['js/script.js', 'js/affine-core.js', 'js/messages.js', 'js/i18n.js', 'js/theme.js', 'js/theme-init.js'];

// 実際の画面スクリプトに入力・変更・クリックを送る
function screen(writeText) {
  const node = () => ({
    value: '', dataset: {}, children: [], classList: { toggle() {} }, events: {},
    setAttribute() {}, querySelector: () => null, querySelectorAll: () => [],
    replaceChildren() { this.children = []; }, append(...items) { this.children.push(...items); },
    addEventListener(type, fn) { this.events[type] = fn; },
  });
  const fields = new Map();
  const get = (id) => {
    if (!fields.has(id)) fields.set(id, node());
    return fields.get(id);
  };
  const copy = get('[data-target="ciphertext"]');
  copy.dataset.target = 'ciphertext';
  const document = {
    ...node(), documentElement: node(), createElement: node, getElementById: get, querySelector: get,
    querySelectorAll: (selector) => selector === '.copy-btn[data-target]' ? [copy] : [],
  };
  const location = { search: '', hash: '', href: 'https://example.org/' };
  vm.runInNewContext(read('js/script.js'), {
    document, window: { location }, navigator: { clipboard: { writeText } }, setTimeout() {}, clearTimeout() {},
    AffineCore: core(), AffineI18n: { init() {}, applyStaticText() {} }, AffineTheme: { refresh() {} }, AffineMessages: { t: (key) => key },
  });
  document.events.DOMContentLoaded();
  get('a-encrypt').value = '5';
  get('b-encrypt').value = '8';
  get('plaintext').value = 'ABC TEST';
  get('encrypt-btn').events.click();
  return { get, copy };
}

test('平文・オプションの変更で古い出力のコピーと転送を止め、共通鍵の変更は両タブに反映する', () => {
  const { get, copy } = screen();
  assert.equal(copy.disabled, false);
  get('strip-spaces-encrypt').checked = true;
  get('strip-spaces-encrypt').events.change();
  assert.equal(get('ciphertext').value, '');
  assert.equal(copy.disabled, true);
  get('sync-cipher-btn').events.click();
  assert.equal(get('ciphertext-input').value, '');
  get('encrypt-btn').events.click();
  get('sync-cipher-btn').events.click();
  get('decrypt-btn').events.click();
  assert.equal(get('plaintext-output').value, 'ABCTEST');
  assert.ok(get('ciphertext').value);
  get('b-decrypt').value = '7';
  get('b-decrypt').events.input();
  assert.equal(get('plaintext-output').value, '');
  assert.equal(get('ciphertext').value, '');
});

test('平文の変更前に始めたコピーの失敗でフォーカスを奪わない', async () => {
  let reject;
  const { get, copy } = screen(() => new Promise((_, fail) => { reject = fail; }));
  const pending = copy.events.click();
  get('plaintext').value = 'NEW';
  get('plaintext').events.input();
  assert.equal(get('ciphertext').value, '');
  reject(new Error('denied'));
  await pending;
  assert.equal(get('toast').textContent, undefined);
});

test('暗号文の編集で以前の結果とその暗号文を渡すリンクを一緒に消す', () => {
  const { get } = screen();
  get('crack-input').value = 'SAMPLE';
  get('crack-btn').events.click();
  assert.ok(get('crack-links').children.length);
  get('crack-input').value = '123';
  get('crack-input').events.input();
  for (const id of ['crack-results', 'crack-status', 'crack-links']) assert.equal(get(id).children.length, 0);
});

test('採点後に解答を書き直したら古い正誤と点数を消す', () => {
  const { get } = screen();
  get('quiz-check').events.click();
  assert.ok(get('quiz-score').children.length);
  const answer = get('quiz-list').children[0].children.find((x) => x.className === 'quiz-answer').children[1];
  answer.value = '1';
  answer.events.input();
  assert.equal(get('quiz-result-0').children.length, 0);
  assert.equal(get('quiz-score').children.length, 0);
});

test('CSP はスクリプト・スタイルを同じ場所のファイルだけに限り、unsafe-inline と外部の通信を許さない', () => {
  const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.equal(csp, "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    + "connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.doesNotMatch(html, /X-Content-Type-Options/);
});

test('HTML に style 属性・インラインのスクリプト・イベントハンドラーがない。外部リンクは noopener noreferrer', () => {
  assert.doesNotMatch(html, /\sstyle=/);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
  for (const tag of html.match(/<script[^>]*>/g)) assert.match(tag, /src="js\/[a-z0-9-]+\.js"/, tag);
  assert.equal((html.match(/<script[^>]*>\s*[^\s<]/g) || []).length, 0);
  for (const a of html.match(/<a [^>]*target="_blank"[^>]*>/g)) assert.match(a, /rel="noopener noreferrer"/, a);
});

test('タブは WAI-ARIA の形（tablist・tab・tabpanel、aria-controls の先が実在）', () => {
  assert.match(html, /role="tablist"/);
  const tabs = [...html.matchAll(/role="tab" id="(tab-[a-z]+)" data-tab="([a-z]+)" aria-controls="([a-z]+)" aria-selected="(true|false)"/g)];
  assert.equal(tabs.length, 6);
  assert.deepEqual(tabs.map((m) => m[4]), ['true', 'false', 'false', 'false', 'false', 'false']);
  assert.deepEqual(tabs.map((m) => m[2]), ['encrypt', 'decrypt', 'crack', 'solve', 'learn', 'quiz']);
  for (const [, id, , panel] of tabs) assert.match(html, new RegExp(`id="${panel}" class="tab-content[^"]*" role="tabpanel" aria-labelledby="${id}"`), id);
});

test('入力欄と出力欄には名前（label か aria-label）がある', () => {
  for (const m of html.matchAll(/<(textarea|input) ([^>]*)>/g)) {
    const attrs = m[2];
    if (/type="checkbox"/.test(attrs)) continue;
    const id = attrs.match(/id="([^"]+)"/)[1];
    assert.ok(html.includes(`for="${id}"`) || /aria-label=/.test(attrs), id);
  }
});

test('data-i18n のキーは辞書にあり、HTML に書いた日本語は辞書の日本語と同じ', () => {
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    assert.ok(MESSAGES.ja[m[1]] !== undefined, m[1]);
    assert.equal(m[2].trim(), MESSAGES.ja[m[1]], m[1]);
  }
  for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
    for (const pair of m[1].split(';')) assert.ok(MESSAGES.ja[pair.split(':')[1]] !== undefined, pair);
  }
});

test('JS は innerHTML・eval・インラインのスタイルを使わない', () => {
  for (const f of SCRIPTS) {
    const src = read(f);
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|\beval\(|new Function/, f);
    assert.doesNotMatch(src, /\.style\.|setAttribute\('style'/, f);
  }
});
