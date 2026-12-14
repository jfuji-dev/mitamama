// Extension Development Host で Mitamama の基本機能が動くかを確かめるスモークテスト。
//
// 使い方: node smoke.mjs [--only a,b] [--out <dir>] [--no-build] [--keep-open]
//   --only       指定したチェックだけ流す（名前はカンマ区切り。--list で一覧）
//   --list       チェック名の一覧を出して終わる
//   --out        結果の出力先（既定: OS の一時フォルダ配下に新規作成）。report.json と
//                失敗したチェックのスクリーンショット（fail-<name>.png）を書く
//   --no-build   事前の `npm run build` を省く（dist/ が最新だと分かっているとき）
//   --keep-open  終わっても VS Code を閉じない（失敗時に画面を見たいとき。Ctrl+C で終了）
//
// ユーザーが普段使っている VS Code には触れない。設定まっさらの VS Code を
// 別プロファイルで起動し、Playwright（_electron）で操作する。
// 終了コード: 全チェック成功なら 0、失敗があれば 1、起動できなければ 2。
import { _electron, chromium } from 'playwright';
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const DEFAULT_VSCODE = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe')
  : '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const VSCODE = process.env.VSCODE_PATH ?? DEFAULT_VSCODE;
const out = path.resolve(opt('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'mitamama-smoke-out-'))));
fs.mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------------------
// チェックの定義。上から順に流す（後のチェックは前の状態に依存しないようにしてある）。
// ---------------------------------------------------------------------------
const checks = [];
const check = (name, title, fn) => checks.push({ name, title, fn });

// --- 作業用ワークスペース ---------------------------------------------------
// VS Code の IPC ソケットのパスは 103 文字までなので、user-data-dir は短い場所に置く。
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mms-'));
const userData = path.join(work, 'ud');
const ws = path.join(work, 'ws');
fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
fs.cpSync(path.join(REPO, 'sample'), ws, { recursive: true });   // demo.md と img/
const EDIT_SRC = [
  '---',
  'title: smoke',
  '---',
  '',
  '# Edit target',
  '',
  'First paragraph.',
  '',
  'Make this word bold here.',
  '',
  '- item one',
  '- item two',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
].join('\n');
fs.writeFileSync(path.join(ws, 'edit.md'), EDIT_SRC);
fs.writeFileSync(path.join(ws, 'new.md'), '# New\n');
const file = (name) => path.join(ws, name);
const read = (name) => fs.readFileSync(file(name), 'utf8');

fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.editor.enablePreview': false,
  'workbench.editorAssociations': { '*.md': 'mitamama.editor' },
  'chat.disableAIFeatures': true,
  'security.workspace.trust.enabled': false,
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.ignoreRecommendations': true,
  'git.enabled': false,
  // 保存は明示的に行い、保存内容を検証する
  'files.autoSave': 'off',
  // 保存ダイアログ（HTML の書き出し先）を OS のダイアログではなく、操作できる Quick Input にする
  'files.simpleDialog.enable': true,
}, null, 1));

// --- 操作ヘルパ ---------------------------------------------------------------
let app, page;
const wait = (ms) => page.waitForTimeout(ms);
const key = async (k, ms = 200) => { await page.keyboard.press(k); await wait(ms); };

/** 条件が満たされるまで待つ。満たされなければ最後の値を添えて失敗させる。 */
async function until(desc, fn, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await wait(200);
  }
  throw new Error(`${desc}（待ち時間切れ。最後の値: ${JSON.stringify(last)}）`);
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

/**
 * コマンドパレットでコマンドを実行する。あいまい検索の先頭行は別のコマンド
 * （例: "File: Save" → "File: Compare Active File with Saved"）になることがあるので、
 * 表示名が完全に一致する行を選んでクリックする。
 */
async function runCommand(title) {
  await page.locator('.part.titlebar').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await key('F1', 400);
  await page.keyboard.type(title, { delay: 10 });
  await wait(500);
  const rows = page.locator('.quick-input-widget .monaco-list-row');
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const label = (await rows.nth(i).locator('.label-name').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (label === title) {
      await rows.nth(i).click();
      await wait(600);
      return;
    }
  }
  await key('Escape');
  throw new Error(`コマンドパレットに "${title}" が見つからない`);
}

/** すべてのエディタを閉じてから、Quick Open でファイルを開き、WYSIWYG のフレームを返す。 */
async function openDoc(name) {
  await runCommand('View: Close All Editors');
  await page.locator('.part.titlebar').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await key('ControlOrMeta+p', 400);
  await page.keyboard.type(name, { delay: 10 });
  await wait(400);
  await key('Enter', 500);
  // WYSIWYG エディタは入れ子の iframe の中。.ProseMirror を持つフレームを探す。
  return await until(`${name} の WYSIWYG エディタが開く`, async () => {
    for (const f of page.frames()) {
      if (f.isDetached()) continue;
      if (await f.locator('.ProseMirror h1').count().catch(() => 0)) return f;
    }
    return undefined;
  }, 20000);
}

const activeTabDirty = () => page.locator('.tab.active.dirty').count().then((n) => n > 0);

async function save() {
  await runCommand('File: Save');
  await until('保存されてタブの未保存マークが消える', async () => !(await activeTabDirty()), 5000);
}

/** フレーム内の body 直下に mermaid の一時要素が残っていないか。 */
const leftoverMermaidTemp = (frame) =>
  frame.evaluate(() => [...document.body.children].filter((e) => /^d?mermaid-/.test(e.id)).length);

/** 1 文字ずつ打つ。書きかけの状態でのプレビュー描画を必ず挟むため、文字ごとに少し待つ。 */
async function typeSlowly(text, ms = 250) {
  for (const ch of text) { await page.keyboard.type(ch); await wait(ms); }
}

/** 段落の末尾にキャレットを置く。 */
async function caretAtEnd(locator) {
  await locator.click();
  await key('End', 100);
}

/**
 * Shift を押しながら Webview 内の要素（の上端寄り）にドロップする。
 *
 * Playwright の mouse は、ドラッグが途中で Webview（別プロセスの iframe）に入ったことを
 * 伝えないので、CDP で直接送る。
 */
async function dropIntoWebview(cdp, data, target) {
  // 要素の代わりに座標 { x, y } も渡せる
  const to = target.boundingBox ? await target.boundingBox() : target;
  const [x, y] = [to.x + 10, to.y + 3];
  const drag = async (type, dx, dy) => {
    await cdp.send('Input.dispatchDragEvent', { type, x: dx, y: dy, data, modifiers: 8 });   // 8 = Shift
    await wait(150);
  };
  // VS Code の画面に入り、dragOver で Shift を見て Webview の覆いが外れてから、Webview に入り直す
  await drag('dragEnter', 200, 300);
  await drag('dragOver', x, y);
  await drag('dragOver', x, y + 1);
  await drag('dragEnter', x, y);
  await drag('dragOver', x, y + 1);
  await drag('drop', x, y);
}

/** エクスプローラーの項目をドロップする。ドラッグの中身は VS Code が実際に載せたものを使う。 */
async function dropFromExplorer(itemName, target) {
  const from = await page.locator('.explorer-folders-view .monaco-list-row', { hasText: itemName }).boundingBox();
  const [x, y] = [from.x + 60, from.y + from.height / 2];
  const cdp = await page.context().newCDPSession(page);
  const mouse = (type, mx, buttons) =>
    cdp.send('Input.dispatchMouseEvent', { type, x: mx, y, button: 'left', buttons, clickCount: 1 });
  try {
    let data;
    cdp.on('Input.dragIntercepted', (e) => { data = e.data; });
    await cdp.send('Input.setInterceptDrags', { enabled: true });
    await mouse('mouseMoved', x, 0);
    await mouse('mousePressed', x, 1);
    for (let i = 1; i <= 6 && !data; i++) { await mouse('mouseMoved', x + i * 5, 1); await wait(50); }
    await until('ドラッグが始まる', () => data, 3000);
    await dropIntoWebview(cdp, data, target);
    // 落とした先が別プロセスなので、ドラッグ元（VS Code の画面）には終了が伝わらない。
    // ドラッグ中のままだとキー入力を受け付けないので、終わらせておく。
    await cdp.send('Input.dispatchDragEvent', { type: 'dragCancel', x, y, data });
    await mouse('mouseReleased', x, 0);
  } finally {
    await cdp.send('Input.setInterceptDrags', { enabled: false });
    await cdp.detach();
  }
}

/** Finder などからファイルをドロップする（ファイル本体が渡る）。 */
async function dropFile(fsPath, target) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await dropIntoWebview(cdp, { items: [], files: [fsPath], dragOperationsMask: 1 }, target);
  } finally {
    await cdp.detach();
  }
}

// --- チェック -------------------------------------------------------------------
const webviewErrors = [];

check('open-wysiwyg', '.md を WYSIWYG エディタで開ける', async () => {
  const f = await openDoc('demo.md');
  const h1 = await f.locator('.ProseMirror h1').first().innerText();
  assert(h1.includes('デモ文書'), `h1 が想定と違う: ${h1}`);
});

check('render-basics', 'demo.md の各記法が描画される', async () => {
  const f = await openDoc('demo.md');
  const pm = f.locator('.ProseMirror');
  const expect = {
    'h2 見出し': ['h2', 5],
    '箇条書き': ['ul li', 1],
    '番号付きリスト': ['ol li', 1],
    'テーブル': ['table', 1],
    '引用': ['blockquote', 1],
    '水平線': ['hr', 1],
    'リンク': ['a[href]', 1],
    '太字': ['strong', 1],
    'フロントマター': ['.frontmatter', 1],
    '数式（KaTeX）': ['.katex', 1],
    '通常のコードブロック': ['.milkdown-code-block:not(.is-code-preview-block)', 1],
  };
  const missing = [];
  for (const [label, [sel, min]] of Object.entries(expect)) {
    const n = await pm.locator(sel).count();
    if (n < min) missing.push(`${label}（${sel}: ${n} 個）`);
  }
  assert(missing.length === 0, `描画されていない要素: ${missing.join(', ')}`);

  // 画像は実際に読み込めているか（Webview のリソースパス解決の確認）
  await until('画像が読み込まれる', () =>
    pm.locator('img').first().evaluate((img) => img.complete && img.naturalWidth > 0), 10000);

  // mermaid ブロックがすべて SVG になり、エラー表示が無いか。Crepe はコードブロックを
  // 画面に入ってから描画するので、ブロックを順にスクロールして描画させる。
  const blocks = (read('demo.md').match(/^```mermaid$/gm) ?? []).length;
  assert(blocks > 0, 'demo.md に mermaid ブロックが無い');
  const codeBlocks = pm.locator('.milkdown-code-block');
  for (let i = 0; i < await codeBlocks.count(); i++) {
    await codeBlocks.nth(i).scrollIntoViewIfNeeded();
    await wait(150);
  }
  await until(`mermaid ブロック ${blocks} 個すべてが SVG になる`, async () => {
    const svgs = await f.locator('.milkdown-code-block .preview-panel .preview svg[id^="mermaid-preview-"]').count();
    return svgs >= blocks;
  }, 30000);
  const errors = await f.locator('.mermaid-preview-error').allInnerTexts();
  assert(errors.length === 0, `mermaid のエラー表示: ${errors.join(' / ').slice(0, 300)}`);
  assert((await leftoverMermaidTemp(f)) === 0, 'mermaid の一時要素が body に残っている');
});

check('missing-image', '読み込めない画像の位置にパスが表示される', async () => {
  const src = '# Images\n\n![無い画像](./img/no-such-block.png)\n\n文中の ![無い](./img/no-such-inline.png) 画像\n\n![ある画像](./img/badge.svg)\n';
  fs.writeFileSync(file('images.md'), src);
  const f = await openDoc('images.md');
  // 実際に見えている文言と大きさで確かめる（属性だけ付いて CSS が効いていない状態を見逃さない）
  const notices = () => f.evaluate(() => [...document.querySelectorAll('.ProseMirror img')].map((img) => {
    const frame = img.parentElement;
    const after = getComputedStyle(frame, '::after');
    const rect = frame.getBoundingClientRect();
    return { text: after.content, visible: rect.width > 50 && rect.height > 10, imgHidden: getComputedStyle(img).display === 'none' };
  }));
  await until('読み込めない 2 つの画像に表示が出る', async () => {
    const [block, inline] = await notices();
    return block.text.includes('./img/no-such-block.png') && block.visible && block.imgHidden
      && inline.text.includes('./img/no-such-inline.png') && inline.visible && inline.imgHidden;
  });
  await page.screenshot({ path: path.join(out, 'missing-image.png') });
  const ok = (await notices())[2];
  assert(ok.text === 'none' && !ok.imgHidden, `読み込める画像にも表示が出た: ${JSON.stringify(ok)}`);
  await wait(1000);   // markdownUpdated のデバウンスを待つ
  assert(!(await activeTabDirty()), '表示を出しただけでタブが未保存（●）になった');
  assert(read('images.md') === src, 'ファイルの中身が変わった');
});

check('drop-explorer-image', 'エクスプローラーから既存の画像をドロップして挿入できる', async () => {
  fs.writeFileSync(file('drop.md'), '# Drop\n\nfirst\n\nsecond\n');
  const before = fs.readdirSync(file('img')).sort();
  const f = await openDoc('drop.md');
  const row = page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'badge.svg' });
  if (!(await row.count())) await page.locator('.explorer-folders-view .monaco-list-row', { hasText: /^img$/ }).click();
  await until('エクスプローラーに画像が出る', () => row.count(), 5000);
  await dropFromExplorer('badge.svg', f.locator('.ProseMirror p', { hasText: 'second' }));
  await until('画像が挿入されて読み込まれる', () =>
    f.locator('.ProseMirror .milkdown-image-block img').first().evaluate((img) => img.complete && img.naturalWidth > 0), 5000);
  await page.screenshot({ path: path.join(out, 'drop-explorer-image.png') });
  await wait(500);   // markdownUpdated のデバウンスを待つ
  await save();
  const saved = read('drop.md');
  assert(saved === '# Drop\n\nfirst\n\n![](img/badge.svg)\n\nsecond\n', `保存内容:\n${saved}`);
  const after = fs.readdirSync(file('img')).sort();
  assert(after.join() === before.join(), `画像が複製された: ${after.join(', ')}`);
});

check('drop-explorer-image-places', '表のセル・コードブロック・図の上や下の余白に落としても画像が入る', async () => {
  const src = ['---', 'title: places', '---', '', '# Places', '', '| a | b |', '| - | - |', '| 1 | 2 |', '', '```js', 'const a = 1;', '```', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', 'last', ''].join('\n');
  const row = page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'badge.svg' });
  const places = {
    '表のセル': (f) => f.locator('td p').first(),
    'セルの余白': (f) => f.locator('td').first(),
    'フロントマター': (f) => f.locator('.frontmatter'),
    'コードブロック': (f) => f.locator('.milkdown-code-block:not(.is-code-preview-block) .cm-content'),
    'mermaid の図': (f) => f.locator('.preview svg').first(),
    // 本文（.ProseMirror）より下の、何も無い所
    '下の余白': async (f) => {
      const body = await f.locator('.ProseMirror').boundingBox();
      const bottom = await f.evaluate(() => window.innerHeight - document.querySelector('.ProseMirror').getBoundingClientRect().top);
      return { x: body.x + body.width / 2, y: body.y + bottom - 12 };
    },
  };
  for (const [label, locate] of Object.entries(places)) {
    // 下の余白だけは、本文が画面より短くないと「本文の外」が無い
    fs.writeFileSync(file('places.md'), label === '下の余白' ? '# Places\n\nlast\n' : src);
    const f = await openDoc('places.md');
    if (label !== '下の余白') await until('図が描画される', () => f.locator('.preview svg').count(), 15000);
    if (!(await row.count())) await page.locator('.explorer-folders-view .monaco-list-row', { hasText: /^img$/ }).click();
    await until('エクスプローラーに画像が出る', () => row.count(), 5000);
    await dropFromExplorer('badge.svg', await locate(f));
    await until(`${label}: 画像が入る`, () => f.locator('.ProseMirror img[src="img/badge.svg"]').count(), 5000);
    await wait(500);
    await save();
    const saved = read('places.md');
    assert(saved.split('badge.svg').length === 2 && saved.includes('![](img/badge.svg)'), `${label}: 保存内容:\n${saved}`);
    if (label.includes('セル')) assert(/^\|.*!\[\]\(img\/badge\.svg\).*\|$/m.test(saved), `セルの外に入った:\n${saved}`);
  }
});

check('drop-explorer-image-scrolled', '長い文書の途中に落としても、入った画像が見えている', async () => {
  fs.writeFileSync(file('long.md'), `# Long\n\n${Array.from({ length: 80 }, (_, i) => `line ${i + 1}.`).join('\n\n')}\n`);
  const f = await openDoc('long.md');
  // カーソルは先頭に置いたまま、途中までスクロールして落とす
  await f.locator('.ProseMirror h1').click();
  const target = f.locator('.ProseMirror p', { hasText: 'line 50.' });
  await target.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await wait(500);
  await dropFromExplorer('badge.svg', target);
  const img = f.locator('.ProseMirror .milkdown-image-block img');
  await until('画像が入る', () => img.count(), 5000);
  await wait(800);
  const visible = await img.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  assert(visible, '入った画像が画面の外にある');
  await save();
});

check('drop-explorer-image-tall', '縦に長い画像の上に落としても、入った画像が見えている', async () => {
  fs.writeFileSync(file('tall.md'), '# Tall\n\n![](./img/tall.svg)\n\nlast\n');
  const f = await openDoc('tall.md');
  const tall = f.locator('.ProseMirror img[src="./img/tall.svg"]');
  await until('長い画像が読み込まれる', () => tall.evaluate((e) => e.naturalWidth > 0 && e.getBoundingClientRect().height > window.innerHeight), 5000);
  // 画像の前後がどちらも画面に入らない所までスクロールして、画面の真ん中に落とす
  await tall.evaluate((e) => window.scrollTo(0, scrollY + e.getBoundingClientRect().top + (e.getBoundingClientRect().height - window.innerHeight) / 2));
  await wait(500);
  const box = await tall.boundingBox();
  const view = await f.evaluate(() => ({ h: window.innerHeight, top: document.querySelector('.ProseMirror').getBoundingClientRect().top }));
  const body = await f.locator('.ProseMirror').boundingBox();
  await dropFromExplorer('badge.svg', { x: box.x + box.width / 2, y: body.y - view.top + view.h / 2 });
  const img = f.locator('.ProseMirror img[src="img/badge.svg"]');
  await until('画像が入る', () => img.count(), 5000);
  await wait(500);
  const visible = await img.evaluate((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; });
  assert(visible, '入った画像が画面の外にある');
  await save();
});

check('drop-file', 'OS のファイルマネージャーから画像をドロップして挿入できる', async () => {
  fs.writeFileSync(file('drop.md'), '# Drop\n\nfirst\n\nsecond\n');
  const outside = path.join(work, 'outside.svg');
  fs.copyFileSync(file('img/badge.svg'), outside);
  const f = await openDoc('drop.md');
  await dropFile(outside, f.locator('.ProseMirror p', { hasText: 'second' }));
  await until('画像が挿入されて読み込まれる', () =>
    f.locator('.ProseMirror .milkdown-image-block img').first().evaluate((img) => img.complete && img.naturalWidth > 0), 5000);
  await wait(500);
  await save();
  assert(fs.existsSync(file('img/outside.svg')), '保存先フォルダにコピーされていない');
  assert(read('drop.md').includes('![](img/outside.svg)'), `保存内容:\n${read('drop.md')}`);
});

check('no-dirty-on-open', '開いただけでは未保存（dirty）にならない', async () => {
  const before = read('demo.md');
  await openDoc('demo.md');
  await wait(2000);   // markdownUpdated のデバウンス（200ms）と mermaid の描画を待つ
  assert(!(await activeTabDirty()), '開いただけでタブが未保存（●）になった');
  assert(read('demo.md') === before, '開いただけでファイルの中身が変わった');
});

check('edit-and-save', '入力・段落内改行（Shift+Enter）を保存できる', async () => {
  const f = await openDoc('edit.md');
  await caretAtEnd(f.locator('.ProseMirror p', { hasText: 'First paragraph.' }));
  await page.keyboard.insertText(' 追記テスト');
  await key('Shift+Enter');
  await page.keyboard.insertText('改行後');
  await until('編集でタブが未保存になる', activeTabDirty, 5000);
  await save();
  const text = read('edit.md');
  assert(text.includes('First paragraph. 追記テスト\\\n改行後'),
    `保存内容に追記・段落内改行（行末の \\）が無い:\n${text}`);
  assert(text.startsWith('---\ntitle: smoke\n---\n'), `フロントマターが崩れた:\n${text}`);
  assert(/\|\s*a\s*\|\s*b\s*\|/.test(text) && text.includes('item two'), `他のブロックが崩れた:\n${text}`);
});

check('toolbar-bold', '選択ツールバーの太字ボタンが効く', async () => {
  const f = await openDoc('edit.md');
  const para = f.locator('.ProseMirror p', { hasText: 'Make this word bold here.' });
  await para.locator('text=bold').first().dblclick().catch(async () => {
    // テキストノードを直接ダブルクリックできない場合は、段落の中央付近を狙う
    await para.dblclick();
  });
  // ダブルクリックで単語が選ばれていなければ、キーボードで選び直す
  const selected = await f.evaluate(() => String(getSelection()));
  if (selected.trim() !== 'bold') {
    await caretAtEnd(para);
    await key('ArrowLeft'); for (let i = 0; i < ' here.'.length - 1; i++) await key('ArrowLeft', 20);
    for (let i = 0; i < 'bold'.length; i++) await key('Shift+ArrowLeft', 20);
  }
  const button = f.locator('.milkdown-toolbar [data-toolbar-item="bold"]');
  await until('選択ツールバーが出る', () => button.isVisible(), 5000);
  await button.click();
  await save();
  const text = read('edit.md');
  assert(text.includes('Make this word **bold** here.'), `太字が保存されていない:\n${text}`);
});

check('external-change', 'ディスク上の変更がエディタに反映される', async () => {
  const f = await openDoc('edit.md');
  fs.writeFileSync(file('edit.md'), read('edit.md') + '\nExternal change line.\n');
  await until('外部で追記した段落が表示される', () =>
    f.locator('.ProseMirror p', { hasText: 'External change line.' }).count(), 10000);
});

check('find-in-document', 'Cmd/Ctrl+F の検索欄で文書の中を検索できる', async () => {
  const filler = Array.from({ length: 60 }, (_, i) => `filler ${i}`).join('\n\n');
  fs.writeFileSync(file('edit.md'), `# Find\n\nstart\n\n${filler}\n\nneedleword here\n`);
  const f = await openDoc('edit.md');
  const before = read('edit.md');
  await f.locator('.ProseMirror p', { hasText: 'start' }).click();
  await key('ControlOrMeta+f');
  const widget = page.locator('.simple-find-part.visible');
  await until('検索欄が開く', () => widget.count(), 5000);
  await page.keyboard.type('needleword', { delay: 40 });
  await key('Enter');
  await until('画面の外にある一致箇所までスクロールする', () =>
    f.locator('.ProseMirror p', { hasText: 'needleword' }).evaluate((p) => {
      const { top, bottom } = p.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    }), 5000);
  await key('Escape');
  await until('検索欄が閉じる', async () => (await widget.count()) === 0, 5000);
  await until('本文にフォーカスが戻る', () =>
    f.evaluate(() => document.hasFocus() && !!document.activeElement?.closest('.ProseMirror')), 5000);
  if (read('edit.md') !== before || await page.locator('.tab.dirty').count()) {
    throw new Error('検索しただけで文書が変わった');
  }
});

/** 見出しの下に、入力ルールで新しいコードブロックを作る（```mermaid / $$）。 */
async function newBlockBelowHeading(f, trigger) {
  await caretAtEnd(f.locator('.ProseMirror h1').first());
  await key('Enter');
  await page.keyboard.type(trigger, { delay: 40 });
  await wait(600);
  const block = f.locator('.milkdown-code-block').last();
  await until('新しいコードブロックができる', () => block.locator('.cm-content').count(), 5000);
  await block.locator('.cm-content').click();
  return block;
}

/** 入力中のコードブロックの状態（ソースが隠れていないか・フォーカス・中身）。 */
const blockState = (block) => block.evaluate((b) => ({
  hostHidden: b.querySelector('.codemirror-host')?.classList.contains('hidden') ?? true,
  focused: b.contains(document.activeElement),
  text: b.querySelector('.cm-content')?.innerText ?? '',
}));

check('mermaid-typing', '新しい mermaid ブロックに 1 文字ずつ書き進められる（#8）', async () => {
  fs.writeFileSync(file('new.md'), '# New\n');
  const f = await openDoc('new.md');
  const block = await newBlockBelowHeading(f, '```mermaid ');
  await typeSlowly('flowchart LR');
  let s = await blockState(block);
  assert(!s.hostHidden && s.focused, `入力途中でソースが隠れた/フォーカスが外れた: ${JSON.stringify(s)}`);
  await page.keyboard.insertText('\n  A --> B');
  await until('図が SVG で描画される', () => block.locator('.preview svg').count(), 10000);
  s = await blockState(block);
  assert(s.text.replace(/\s+/g, ' ').trim() === 'flowchart LR A --> B', `入力した文字列が崩れた: ${JSON.stringify(s.text)}`);
  assert((await leftoverMermaidTemp(f)) === 0, '構文エラーの描画で mermaid の一時要素が body に残った');
  await save();
  assert(read('new.md').includes('```mermaid\nflowchart LR\n  A --> B\n```'), `保存内容:\n${read('new.md')}`);
});

check('latex-typing', '新しい数式ブロックに 1 文字ずつ書き進められる', async () => {
  fs.writeFileSync(file('new.md'), '# New\n');
  const f = await openDoc('new.md');
  const block = await newBlockBelowHeading(f, '$$ ');
  await typeSlowly('x^2 + y');
  const s = await blockState(block);
  assert(!s.hostHidden && s.focused, `入力途中でソースが隠れた/フォーカスが外れた: ${JSON.stringify(s)}`);
  assert(s.text.trim() === 'x^2 + y', `入力した文字列が崩れた: ${JSON.stringify(s.text)}`);
  await until('数式が KaTeX で描画される', () => block.locator('.preview .katex').count(), 5000);
  await save();
  assert(read('new.md').includes('$$\nx^2 + y\n$$'), `保存内容:\n${read('new.md')}`);
});

check('mermaid-open-in-tab', 'mermaid の図を別タブで開ける', async () => {
  const f = await openDoc('demo.md');
  const mermaidTitle = f.locator('.ProseMirror h2', { hasText: 'mermaidの確認用' }).first();
  await mermaidTitle.scrollIntoViewIfNeeded();
  const block = f.locator('.milkdown-code-block', { has: f.locator('.preview svg') }).first();
  await until('mermaid が描画される', () => block.count(), 30000);
  await block.scrollIntoViewIfNeeded();
  await block.hover();
  const tabsBefore = await page.locator('.tabs-container .tab').count();
  await block.locator('.open-mermaid-in-editor-button').click();
  await until('タブが増える', async () => (await page.locator('.tabs-container .tab').count()) > tabsBefore, 5000);
  await until('別タブの Webview に図が描画される', async () => {
    for (const fr of page.frames()) {
      if (fr.isDetached() || fr === f) continue;
      const hasSvg = await fr.locator('svg[id]').count().catch(() => 0);
      const isEditor = await fr.locator('.ProseMirror').count().catch(() => 0);
      if (hasSvg && !isEditor) return true;
    }
    return false;
  }, 15000);
});

check('export-html', 'HTML として書き出せ、ブラウザで画面と同じ内容が出る', async () => {
  // Crepe はコードブロックを画面に入っている間だけ描画し、画面外に出て 5 秒経つと
  // 描画を捨ててソース（.milkdown-code-block-placeholder）に戻す。スクロールせずに
  // 書き出し、画面外の mermaid・数式ブロックも描き直されて出ることを確かめる。
  // 先頭の図は一度描画させてから末尾へ移り、片付けられるのを待つ。
  const f = await openDoc('demo.md');
  const src = read('demo.md');
  const mermaidBlocks = (src.match(/^```mermaid$/gm) ?? []).length;
  const mathBlocks = (src.match(/^\$\$$/gm) ?? []).length / 2;
  assert(mermaidBlocks > 0 && mathBlocks > 0, 'demo.md に mermaid か数式ブロックが無い');
  await f.locator('.ProseMirror p').last().scrollIntoViewIfNeeded();
  await wait(6000);
  const placeholders = await f.locator('.milkdown-code-block-placeholder').count();
  assert(placeholders > 0, '画面外のコードブロックが placeholder になっていない（前提が崩れた）');

  const target = file('exported.html');
  fs.rmSync(target, { force: true });
  await runCommand('Mitamama: Export as HTML...');
  // 簡易保存ダイアログ（files.simpleDialog.enable）のパス欄を書き出し先に置き換える
  const input = page.locator('.quick-input-widget input');
  await until('保存ダイアログが出る', () => input.isVisible(), 10000);
  await input.fill(target);
  await key('Enter', 800);
  await until('HTML が書き出される', () => fs.existsSync(target), 15000);
  await key('Escape');   // 完了通知

  fs.copyFileSync(target, path.join(out, 'export-html.html'));   // 後から中身を見られるように
  const html = fs.readFileSync(target, 'utf8');
  // CSS のセレクタ（[contenteditable] など）は対象外にして、本文の HTML だけを見る
  const body = html.replace(/<style>[\s\S]*?<\/style>/g, '');
  assert(!/<script/i.test(body), 'スクリプトが含まれている');
  assert(!/\scontenteditable=/i.test(body), '編集用の属性が残っている');
  assert(!/vscode-resource|vscode-cdn/.test(body), '本文に Webview 専用の URL が残っている');

  // ブラウザで開き、Webview の外でも描画されるかを見る
  const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {});
  try {
    const view = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await view.goto(pathToFileURL(target).href);
    const stats = await view.evaluate(() => ({
      h1: document.querySelector('.ProseMirror h1')?.textContent ?? '',
      // 書き出しの配色で描き直した図は mermaid-export-*、画面のままの図は mermaid-preview-*
      mermaid: document.querySelectorAll('.preview svg[id^="mermaid-"]').length,
      mermaidErrors: document.querySelectorAll('.mermaid-preview-error').length,
      mathBlocks: document.querySelectorAll('.milkdown-code-block .preview .katex-display').length,
      katex: document.querySelectorAll('.katex').length,
      // 描画されずソースのまま残った mermaid / 数式ブロック
      unrenderedSources: [...document.querySelectorAll('.milkdown-code-block-placeholder code')]
        .map((c) => c.textContent).filter((t) => /^\s*(flowchart|graph|sequenceDiagram)|\\sum/.test(t)).length,
      imagesLoaded: [...document.images].every((img) => img.complete && img.naturalWidth > 0),
      images: document.images.length,
      editingUi: document.querySelectorAll('.milkdown-block-handle, .milkdown-toolbar, .wysiwyg-menu, .frontmatter').length,
      bodyBg: getComputedStyle(document.querySelector('.milkdown')).backgroundColor,
    }));
    await view.screenshot({ path: path.join(out, 'export-html.png'), fullPage: true });
    // 段階 2（PDF 化）の下見として、ブラウザの印刷でも PDF にしておく（print.css が効くか目で見る用）
    await view.pdf({ path: path.join(out, 'export-html.pdf'), format: 'A4', printBackground: true });
    assert(stats.h1.includes('デモ文書'), `見出しが違う: ${JSON.stringify(stats)}`);
    assert(stats.mermaid === mermaidBlocks && stats.mermaidErrors === 0,
      `mermaid ブロック ${mermaidBlocks} 個がすべて図になっていない: ${JSON.stringify(stats)}`);
    assert(stats.mathBlocks === mathBlocks, `数式ブロック ${mathBlocks} 個がすべて描画されていない: ${JSON.stringify(stats)}`);
    assert(stats.unrenderedSources === 0, `ソースのまま残ったブロックがある: ${JSON.stringify(stats)}`);
    assert(stats.katex > 0 && stats.images > 0 && stats.imagesLoaded, `数式か画像が出ていない: ${JSON.stringify(stats)}`);
    assert(stats.editingUi === 0, `編集用の UI が残っている: ${JSON.stringify(stats)}`);
    // 既定の配色（mitamama.html.colorMode = light）は、ダークテーマで編集していても白背景
    assert(stats.bodyBg === 'rgb(255, 255, 255)', `ライトの配色になっていない: ${JSON.stringify(stats)}`);
  } finally {
    await browser.close();
  }
});

check('export-pdf', 'PDF として書き出せる（PC の Edge / Chrome で印刷）', async () => {
  // export-html と同じく、画面外のブロックが片付けられた状態から書き出す
  const f = await openDoc('demo.md');
  await f.locator('.ProseMirror p').last().scrollIntoViewIfNeeded();
  await wait(6000);

  const target = file('exported.pdf');
  fs.rmSync(target, { force: true });
  await runCommand('Mitamama: Export as PDF...');
  const input = page.locator('.quick-input-widget input');
  await until('保存ダイアログが出る', () => input.isVisible(), 10000);
  await input.fill(target);
  await key('Enter', 800);
  // ブラウザの起動と印刷を待つ。書き込みは一度に行われるので、ファイルが現れれば完成している
  await until('PDF が書き出される', () => fs.existsSync(target) && fs.statSync(target).size > 0, 60000);
  await key('Escape');   // 完了通知
  fs.copyFileSync(target, path.join(out, 'export-pdf.pdf'));   // 後から目で見られるように

  const pdf = fs.readFileSync(target).toString('latin1');
  const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  assert(pdf.startsWith('%PDF-'), 'PDF ではない');
  assert(pages >= 2, `ページ数が少なすぎる: ${pages}`);
  // 既定の用紙は A4（595 x 842 pt 前後）
  assert(/\/MediaBox\s*\[\s*0 0 59[45](\.\d+)? 84[12](\.\d+)?\s*\]/.test(pdf), 'A4 になっていない');
  // 見出しが PDF のしおりになっている（--generate-pdf-document-outline）
  assert(/\/Outlines/.test(pdf), 'しおり（/Outlines）が無い');
});

check('page-break', '改ページを入れて保存でき、PDF がその位置でページ分けされる', async () => {
  const html = '<div style="break-before: page;"></div>';
  fs.writeFileSync(file('break.md'), `# Break\n\nfirst page\n\n${html}\n\nsecond page\n`);
  const f = await openDoc('break.md');
  const markers = f.locator('.ProseMirror .page-break-marker');
  assert((await markers.count()) === 1, '改ページの目印が出ていない');
  assert(await markers.first().isVisible(), '改ページの目印が見えない');
  assert(!(await activeTabDirty()), '開いただけで未保存になった');

  // スラッシュメニューから末尾にもう 1 つ入れる
  await caretAtEnd(f.locator('.ProseMirror p', { hasText: 'second page' }));
  await key('Enter');
  await page.keyboard.type('/page', { delay: 80 });
  await wait(600);
  await key('Enter', 600);
  await page.keyboard.insertText('third page');
  await until('2 つ目の改ページが入る', async () => (await markers.count()) === 2, 5000);
  await f.locator('.ProseMirror').screenshot({ path: path.join(out, 'page-break.png') });
  await wait(500);
  await save();
  const expected = `# Break\n\nfirst page\n\n${html}\n\nsecond page\n\n${html}\n\nthird page\n`;
  assert(read('break.md') === expected, `保存内容が違う:\n${read('break.md')}`);

  const target = file('break.pdf');
  fs.rmSync(target, { force: true });
  await runCommand('Mitamama: Export as PDF...');
  const input = page.locator('.quick-input-widget input');
  await until('保存ダイアログが出る', () => input.isVisible(), 10000);
  await input.fill(target);
  await key('Enter', 800);
  await until('PDF が書き出される', () => fs.existsSync(target) && fs.statSync(target).size > 0, 60000);
  await key('Escape');   // 完了通知
  fs.copyFileSync(target, path.join(out, 'page-break.pdf'));
  const pages = (fs.readFileSync(target).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  assert(pages === 3, `3 ページになっていない: ${pages}`);
});

/** ウィンドウの中身の大きさを変える（終わったら既定の 1280x1000 に戻す）。 */
const setWindowSize = (w, h = 1000) => app.evaluate(({ BrowserWindow }, [w, h]) => {
  BrowserWindow.getAllWindows()[0].setContentSize(w, h);
}, [w, h]);

check('block-handle-narrow', '幅が狭くてもブロックハンドルの「＋」が見えて押せる（#14）', async () => {
  const f = await openDoc('demo.md');
  const para = f.locator('.ProseMirror > p').first();
  const problems = [];
  try {
    // Webview の幅が本文の上限（996px）より狭い・少し広い・十分広い、の各場合を見る
    for (const w of [800, 1100, 1280, 1340, 1400, 1620, 1700]) {
      await setWindowSize(w);
      await wait(500);
      await para.scrollIntoViewIfNeeded();
      // ハンドルは mousemove で出る。一度外してから乗せ直して位置を計算し直させる
      await f.locator('.ProseMirror h1').first().hover();
      await wait(200);
      await para.hover({ position: { x: 10, y: 5 } });
      const r = await until(`ウィンドウ幅 ${w}px でブロックハンドルが出る`, () => f.evaluate(() => {
        const handle = document.querySelector('.milkdown-block-handle[data-show="true"]');
        const plus = handle?.querySelector('.operation-item');
        if (!plus) return undefined;
        const b = plus.getBoundingClientRect();
        if (b.width === 0) return undefined;
        // 中心をクリックしたときに「＋」自身に当たるか（はみ出し・他の要素との重なり）
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { left: b.left, right: b.right, viewport: innerWidth, clickable: !!hit && plus.contains(hit) };
      }), 5000);
      if (r.left < 0 || r.right > r.viewport || !r.clickable) {
        problems.push(`ウィンドウ ${w}px（Webview ${r.viewport}px）: 「＋」の left=${Math.round(r.left)} right=${Math.round(r.right)} clickable=${r.clickable}`);
      }
    }
  } finally {
    await setWindowSize(1280);
    await wait(500);
  }
  assert(problems.length === 0, `「＋」がはみ出している・押せない:\n${problems.join('\n')}`);
});

check('no-webview-errors', 'Webview のコンソールにエラーが出ていない', async () => {
  assert(webviewErrors.length === 0,
    `コンソールエラー ${webviewErrors.length} 件:\n${webviewErrors.slice(0, 10).join('\n')}`);
});

// ---------------------------------------------------------------------------
// 実行
// ---------------------------------------------------------------------------
if (flag('--list')) {
  for (const c of checks) console.log(`${c.name.padEnd(22)} ${c.title}`);
  process.exit(0);
}
const only = opt('--only', '')?.split(',').filter(Boolean) ?? [];
const unknown = only.filter((n) => !checks.some((c) => c.name === n));
if (unknown.length) { console.error(`不明なチェック: ${unknown.join(', ')}（--list で一覧）`); process.exit(2); }
const selected = only.length ? checks.filter((c) => only.includes(c.name)) : checks;

if (!flag('--no-build')) {
  console.log('npm run build ...');
  execSync('npm run build', { cwd: REPO, stdio: 'ignore' });
}
if (!fs.existsSync(VSCODE)) {
  console.error(`VS Code が見つからない: ${VSCODE}（環境変数 VSCODE_PATH で指定）`);
  process.exit(2);
}

app = await _electron.launch({
  executablePath: VSCODE,
  args: [
    ws,
    `--extensionDevelopmentPath=${REPO}`,
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(work, 'exts')}`,
    '--locale=en',
    '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--new-window',
  ],
});
page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0];
  win.setContentSize(1280, 1000);
  win.center();
});
// Webview（vscode-webview://）由来のコンソールエラーだけを拾う。VS Code 本体のものは対象外。
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const url = msg.location()?.url ?? '';
  if (url.startsWith('vscode-webview://')) webviewErrors.push(`${msg.text()} (${url.split('/').pop()})`);
});
await page.waitForSelector('.explorer-folders-view', { timeout: 30000 }).catch(() => {});
await wait(800);

const results = [];
for (const c of selected) {
  const t0 = Date.now();
  process.stdout.write(`- ${c.name} ... `);
  try {
    await c.fn();
    results.push({ name: c.name, title: c.title, ok: true, ms: Date.now() - t0 });
    console.log('PASS');
  } catch (e) {
    const shot = path.join(out, `fail-${c.name}.png`);
    await page.screenshot({ path: shot }).catch(() => {});
    results.push({ name: c.name, title: c.title, ok: false, ms: Date.now() - t0, error: e.message, screenshot: shot });
    console.log('FAIL');
    console.log(`    ${e.message.split('\n').join('\n    ')}`);
    // 失敗したチェックが開いたダイアログ等が後続を巻き込まないように閉じておく
    await key('Escape').catch(() => {});
  }
  // 未保存のまま残ると次の「すべて閉じる」で保存確認ダイアログが出るので、元に戻しておく
  if (await activeTabDirty().catch(() => false)) await runCommand('File: Revert File').catch(() => {});
}

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ results, webviewErrors }, null, 1));
console.log(`\n${results.length - failed.length}/${results.length} PASS  （結果: ${out}）`);

if (flag('--keep-open')) {
  console.log('--keep-open: VS Code は開いたまま。Ctrl+C で終了');
  await new Promise(() => {});
}
await app.close();
fs.rmSync(work, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
