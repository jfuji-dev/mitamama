// README のデモ映像を録画する。
//
// 使い方: node record.mjs [--out <dir>] [--no-record] [--debug]
//   --out       出力先（既定: OS の一時フォルダ配下に新規作成）。raw.webm と meta.json を書く
//   --no-record 録画せずに操作だけ流す（シナリオの調整用）
//   --debug     要所でスクリーンショット（<out>/shot-*.png）を撮る
//
// ユーザーが普段使っている VSCode には触れない。設定まっさらの VSCode を
// 別プロファイルで起動し、Playwright（_electron）で操作して録画する。
import { _electron } from 'playwright';
import fs from 'fs';
import os from 'os';
import path from 'path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };

const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO = path.resolve(HERE, '../../../..');
const VSCODE = process.env.VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const record = !flag('--no-record');
const debug = flag('--debug');
const out = path.resolve(opt('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'mitamama-demo-out-'))));
fs.mkdirSync(out, { recursive: true });

// 画面サイズ。高さが足りないと「＋」で開くブロックメニューが上向きに開き、
// タブ部分が見切れる。1000 あれば下向きに開く。
const W = 1280, H = 1000;

// VSCode の IPC ソケットのパスは 103 文字までなので、user-data-dir は短い場所に置く。
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-'));
const userData = path.join(work, 'ud');
const ws = path.join(work, 'ws');
fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
fs.mkdirSync(ws, { recursive: true });
const DOC = path.join(ws, 'notes.md');
fs.writeFileSync(DOC, '# Weekly Meeting\n');

// 映像に余計なものが映らないようにする設定。
fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
  'workbench.colorTheme': 'Default Light Modern',
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.activityBar.location': 'hidden',
  'workbench.statusBar.visible': false,
  'workbench.layoutControl.enabled': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.editor.enablePreview': false,
  // .md を最初から WYSIWYG エディタで開く
  'workbench.editorAssociations': { '*.md': 'mitamama.editor' },
  'window.commandCenter': false,
  'chat.commandCenter.enabled': false,
  'chat.disableAIFeatures': true,
  'editor.minimap.enabled': false,
  'editor.fontSize': 15,
  'editor.wordWrap': 'on',
  'editor.lineNumbers': 'off',
  'editor.glyphMargin': false,
  'editor.folding': false,
  'editor.renderLineHighlight': 'none',
  'editor.occurrencesHighlight': 'off',
  'editor.selectionHighlight': false,
  'editor.overviewRulerBorder': false,
  'editor.hideCursorInOverviewRuler': true,
  'editor.scrollbar.vertical': 'hidden',
  'editor.stickyScroll.enabled': false,
  'breadcrumbs.enabled': false,
  'security.workspace.trust.enabled': false,
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.ignoreRecommendations': true,
  'git.enabled': false,
  'files.autoSave': 'afterDelay',
}, null, 1));

const tLaunch = Date.now();
const app = await _electron.launch({
  executablePath: VSCODE,
  args: [
    ws,
    `--extensionDevelopmentPath=${REPO}`,
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(work, 'exts')}`,
    '--locale=en',
    '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--new-window',
  ],
  recordVideo: record ? { dir: path.join(work, 'video'), size: { width: W, height: H } } : undefined,
});
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }, [w, h]) => {
  const win = BrowserWindow.getAllWindows()[0];
  win.setContentSize(w, h);
  win.center();
}, [W, H]);

const wait = (ms) => page.waitForTimeout(ms);
const type = (t, delay = 45) => page.keyboard.type(t, { delay });
const key = async (k, ms = 250) => { await page.keyboard.press(k); await wait(ms); };
const press = async (k, n, ms = 45) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await wait(ms); } };
// 録画にマウスカーソルは映らないが、ホバーで出るツールチップや分割線のハイライトは映る。
// 操作のあとは毎回マウスを右下の何もない所へ逃がす。
const park = () => page.mouse.move(W - 10, H - 20);
const moveTo = async (loc) => {
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await wait(150);
};
const clickAt = async (loc) => { await moveTo(loc); await page.mouse.down(); await page.mouse.up(); };
let shotNo = 0;
const shot = async (name) => {
  if (debug) await page.screenshot({ path: path.join(out, `shot-${String(++shotNo).padStart(2, '0')}-${name}.png`) });
};

// --- 準備（この部分は映像の冒頭で切り落とす） ---
await page.waitForSelector('.explorer-folders-view');
await wait(500);
await key('Meta+b', 400);                 // サイドバーを隠す（フォーカスがまだワークベンチにある今のうちに）
await key('Meta+p', 500);                 // Quick Open でファイルを開く
await type('notes.md', 20);
await key('Enter', 300);

// WYSIWYG エディタは入れ子の iframe の中。.ProseMirror を持つフレームを探す。
let frame;
for (let i = 0; i < 60 && !frame; i++) {
  for (const f of page.frames()) {
    if (await f.locator('.ProseMirror').count().catch(() => 0)) frame = f;
  }
  if (!frame) await wait(200);
}
if (!frame) throw new Error('WYSIWYG エディタが開きませんでした（npm run build 済みか確認）');
// エディタの枠が出てから本文が届くまで「Please enter...」だけの時間がある。見出しが出るまで待つ。
await frame.locator('.ProseMirror h1').waitFor();
await park();
await wait(1500);
const startOffset = (Date.now() - tLaunch) / 1000;   // ここからが本編
const pm = frame.locator('.ProseMirror');
const toolbar = (item) => frame.locator(`.milkdown-toolbar [data-toolbar-item="${item}"]`);
await shot('start');

// --- 本編: WYSIWYG だけで編集する ---

// ブロックの左に出る「＋」→ メニューのタブ → 項目、の順にクリックして、そのブロックの下に挿入する。
// 空の段落の「＋」から挿入すると、その段落が <br /> として残るので、中身のあるブロック（見出しなど）から挿入する。
const insertBelow = async (target, tab, item) => {
  await moveTo(target);
  await wait(300);
  await clickAt(frame.locator('.milkdown-block-handle .operation-item').first());
  await wait(600);
  await shot(`menu-${item}`);
  // 開いた時点で選ばれているタブ（Text）はクリックしない
  const tabEl = frame.locator('.milkdown-slash-menu .tab-group li', { hasText: tab });
  if (!(await tabEl.getAttribute('class'))?.includes('selected')) {
    await clickAt(tabEl);
    await wait(450);
  }
  await clickAt(frame.locator('.milkdown-slash-menu .menu-group li', { hasText: item }).first());
  await park();
  await wait(400);
};

await wait(1200);
// 見出しも「＋」→ Text → Heading 2 で挿入する。Text タブは開いた時点で選ばれている。
await insertBelow(pm.locator('h1'), 'Text', 'Heading 2');
await type('Agenda');
await wait(300);

// 箇条書きは「＋」→ List → Bullet List で挿入し、2 項目目以降は Enter で続ける。
await insertBelow(pm.locator('h2').last(), 'List', 'Bullet List');

// 太字・斜体は記法やショートカットではなく、文字を選んで出るツールバーのボタンで付ける。
// （Meta+B は Webview から VSCode に抜けてフォーカスを失うことがある）
await type('Decide the release date for v1.0');
await wait(300);
await press('ArrowLeft', ' for v1.0'.length, 15);
await press('Shift+ArrowLeft', 'release date'.length);
await wait(400);
await clickAt(toolbar('bold'));
await wait(600);
await park();
await key('End', 150);
await key('Enter');

await type('Review the new design');
await wait(300);
await press('Shift+ArrowLeft', 'new design'.length);
await wait(400);
await clickAt(toolbar('italic'));
await wait(600);
await park();
await key('End', 150);
await key('Enter');
// 3 行目は、後で「＋」メニューが下向きに開くだけの高さを稼ぐ役も兼ねる。
await type('Plan the user test');
await wait(300);

// 次の見出しは、リストの最後の項目の「＋」から挿入する。
await insertBelow(pm.locator('li').last(), 'Text', 'Heading 2');
await type('TODO');
await wait(300);
// タスクリストも「＋」→ List → Task List で挿入する。
await insertBelow(pm.locator('h2').last(), 'List', 'Task List');
await type('Share the slides');
await key('Enter');
await type('Set up the staging server');
await wait(500);
await clickAt(pm.locator('.label.unchecked').first());
await park();
await wait(1000);
await insertBelow(pm.locator('li').last(), 'Text', 'Heading 2');
await type('Flow');
await wait(400);
await shot('before-mermaid');

// mermaid も「＋」→ Advanced → Mermaid で挿入する。
await insertBelow(pm.locator('h2').last(), 'Advanced', 'Mermaid');
await wait(300);

// mermaid ブロックは「常にプレビュー表示」なので、1 文字入れるとソースが隠れる。
// 1 行目を入れたらすぐソース表示を開き、以降はコードとプレビューを並べたまま書く。
// 1 文字ずつ打つと書きかけのたびに赤いエラーが出るので、1 行ずつ入れて図を育てる。
const block = pm.locator('.milkdown-code-block').last();
await block.locator('.cm-content').click();
await page.keyboard.insertText('flowchart LR');
await wait(150);
await block.hover();
await block.locator('.preview-toggle-button').click();
await wait(900);
await block.locator('.cm-line').last().click();
await key('End', 100);
for (const line of ['\n  A[Plan] --> B[Build]', '\n  B --> C[Release]']) {
  await page.keyboard.insertText(line);
  await wait(1300);
}
await clickAt(block.locator('.preview-toggle-button'));
await park();
await wait(1500);
await shot('mermaid-done');

// --- 最後: 左を元の Markdown にして並べる ---
await page.locator('.editor-actions [aria-label^="Split Editor Right"]').first().click();
await wait(1200);
await page.locator('.editor-group-container').first().locator('.tab').first().click();
await wait(300);
await key('F1', 500);
await type('Reopen Editor With Text Editor', 20);
await wait(500);
await key('Enter', 800);
await park();
await wait(3000);
await shot('final');

await app.close();
const markdown = fs.readFileSync(DOC, 'utf8');
fs.writeFileSync(path.join(out, 'result.md'), markdown);

let video;
if (record) {
  const dir = path.join(work, 'video');
  const file = fs.readdirSync(dir).find((f) => f.endsWith('.webm'));
  video = path.join(out, 'raw.webm');
  fs.renameSync(path.join(dir, file), video);
}
fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify({ startOffset, width: W, height: H, video }, null, 2));
fs.rmSync(work, { recursive: true, force: true });
console.log(`out: ${out}`);
console.log(`startOffset: ${startOffset}`);
console.log('--- result.md ---');
console.log(markdown);
