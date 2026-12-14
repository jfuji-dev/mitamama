---
name: smoke-test
description: Mitamama を Extension Development Host（設定まっさらの別プロファイルの VS Code）で実際に起動し、Playwright で操作して基本機能が壊れていないかを確かめるスモークテスト。.md を WYSIWYG で開く・各記法の描画・開いただけで dirty にならない・編集と保存・ツールバー・外部変更の反映・mermaid / 数式ブロックへの入力・mermaid の別タブ表示・狭い幅でのブロックハンドル・Webview のコンソールエラーを一括でチェックする。「動作確認して」「実機で確認して」「拡張機能ホストで動くか見て」「リリース前にひととおり確認」「依存を上げたけど壊れていない？」「この修正で他が壊れていないか」など、単体テストでは分からない実際の動作の確認が必要な場面では、スキル名を言われなくても使う。Webview・Milkdown/Crepe・mermaid まわりを変更した後や、npm 依存を更新した後の確認にも使う。
---

# Extension Development Host でのスモークテスト

単体テスト（`npm test`、jsdom）では Crepe の Vue コンポーネントや mermaid のレイアウト計算、
Webview と拡張機能ホストのやり取りが本物では動かない。実際の VS Code に拡張機能を読み込ませて、
ユーザーがやる操作をひととおり自動で流し、基本機能が壊れていないかを確かめる。

本体は [scripts/smoke.mjs](scripts/smoke.mjs)。ユーザーが普段使っている VS Code には触れない。
一時フォルダに専用のプロファイルとワークスペース（`sample/` の写し + テスト用の `edit.md` / `new.md`）を
作り、`--extensionDevelopmentPath` で別の VS Code を起動して、Playwright（`_electron`）で操作する。
終わったら一時フォルダごと消す。

## 前提

- VS Code がある。既定の場所は macOS が `/Applications/Visual Studio Code.app`、Windows が
  `%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`（別の場所なら環境変数 `VSCODE_PATH` に実行ファイルのパスを入れる）
- 保存ダイアログは `files.simpleDialog.enable` で VS Code の Quick Input にしてあり、OS のダイアログは出ない
- テスト用の依存はスキル内だけに入れる。拡張機能本体の `package.json` には足さない:

  ```bash
  npm install --prefix .claude/skills/smoke-test/scripts
  ```

- 実行中は VS Code のウィンドウが前面に出て勝手に操作される（1〜2 分）。ユーザーの作業を邪魔するので、
  流す前に一言伝える。

## 実行

```bash
node .claude/skills/smoke-test/scripts/smoke.mjs
```

先頭で `npm run build` を走らせるので、`dist/` が古いまま流れる心配はない（`--no-build` で省ける）。
各チェックの結果が `PASS` / `FAIL` で出て、最後に `N/M PASS` と結果フォルダが出る。
全部通れば終了コード 0、失敗があれば 1、VS Code が起動できなければ 2。

| オプション | 用途 |
|---|---|
| `--list` | チェックの一覧を出す |
| `--only a,b` | 指定したチェックだけ流す（直したところだけ確かめ直すとき） |
| `--out <dir>` | 結果の出力先。`report.json` と、失敗したチェックのスクリーンショット `fail-<name>.png` |
| `--keep-open` | 終わっても VS Code を閉じない（失敗した画面を自分の目で見たいとき） |

## チェック項目

| 名前 | 確かめていること |
|---|---|
| `open-wysiwyg` | `.md` が Mitamama の WYSIWYG エディタで開く |
| `render-basics` | `sample/demo.md` の見出し・リスト・表・引用・水平線・リンク・太字・フロントマター・数式・コードブロックが描画され、画像が読み込まれ、mermaid が全部 SVG になる（エラー表示なし） |
| `missing-image` | 読み込めない画像（単独行・文中）の位置に文言とパスが見え、それだけでは未保存にならない（Issue #37 の回帰確認）。結果フォルダに `missing-image.png` を残す |
| `drop-explorer-image` | エクスプローラーの画像を `Shift` を押しながらドロップすると、複製されずに相対パスの画像として入り、保存される（Issue #36）。結果フォルダに `drop-explorer-image.png` を残す |
| `drop-explorer-image-places` | 表のセル（文字の上と余白）・フロントマター・コードブロック・mermaid の図の上や、本文より下の余白に落としても画像が入る |
| `drop-explorer-image-scrolled` | カーソルが先頭にある長い文書の途中に落としても、画面が飛ばず、入った画像が見えている |
| `drop-explorer-image-tall` | 画面より縦に長い画像の上に落としても、入った画像が見える所までスクロールする |
| `drop-file` | OS のファイルマネージャーからのドロップ（CDP で再現）で、画像が `img/` にコピーされて入る |
| `no-dirty-on-open` | 開いただけでタブが未保存（●）にならず、ファイルも書き換わらない |
| `edit-and-save` | 入力と `Shift+Enter`（段落内改行 → 行末の `\`）が保存され、フロントマター・リスト・表が崩れない |
| `toolbar-bold` | 文字を選んで出るツールバーの太字ボタンが `**…**` として保存される |
| `external-change` | ディスク上でファイルを書き換えると、エディタに反映される |
| `find-in-document` | `Cmd/Ctrl+F` で検索欄が開き、画面の外の一致箇所までスクロールする。閉じると本文に戻り、文書は未保存にならない |
| `mermaid-typing` | 新しい mermaid ブロックに 1 文字ずつ書き進められる（書きかけの構文エラーでソースが隠れない・エラー要素が body に溜まらない。Issue #8 の回帰確認） |
| `latex-typing` | 新しい数式ブロック（`$$`）に 1 文字ずつ書き進められる |
| `mermaid-open-in-tab` | mermaid の「新しいタブで開く」ボタンで、別タブに図が出る |
| `export-html` | 文書の末尾までスクロールして 6 秒待ち、Crepe が画面外のコードブロックの描画を捨てた状態で「Mitamama: Export as HTML...」を実行する。書き出した HTML を Playwright のブラウザ（Windows では Edge）で開き、見出し・画像に加えて、`demo.md` の mermaid と数式ブロックが（画面外のものも）すべて描画済みで出ており、既定の配色（`mitamama.html.colorMode` = light）で背景が白く、編集用の UI・属性・スクリプト・Webview 専用 URL が無いことを確かめる。結果フォルダに `export-html.html` / `.png` と、印刷で作った `export-html.pdf` を残す |
| `export-pdf` | `export-html` と同じ状態から「Mitamama: Export as PDF...」を実行し、PC の Edge / Chrome で PDF ができること（`%PDF-`、2 ページ以上、A4、見出しのしおり `/Outlines`）を確かめる。結果フォルダに `export-pdf.pdf` を残す |
| `page-break` | 改ページの目印が出て、スラッシュメニューからも挿入でき、`<div style="break-before: page;"></div>` として保存される。書き出した PDF がその位置で 3 ページに分かれる。結果フォルダに `page-break.png` / `.pdf` を残す |
| `block-handle-narrow` | ウィンドウ幅を何段階か変えても、ブロックハンドルの「＋」が Webview の左端からはみ出さず、クリックできる（Issue #14 の回帰確認） |
| `no-webview-errors` | ここまでの操作で Webview のコンソールにエラーが出ていない（最後に流す） |

対象外: 差分表示（ソース管理の Git が要る）、画像の貼り付け、画像としてコピー（クリップボード）、
リンクのクリック、設定メニュー（プレビュースタイル等の切り替え）。これらに関わる変更をしたときは、
チェックを足すか、ユーザーに手で確かめてもらう。

## 失敗したとき

1. 出力のメッセージと `fail-<name>.png` を見る。メッセージには、待っていた条件と最後に観測した値が入っている。
2. **製品の不具合か、テストの操作の問題かを切り分ける。** 例えば次のような場合は、テストの操作のほうを疑う:
   - コマンドパレットの表示名が変わった
   - VS Code の更新で DOM が変わった
   - Crepe がブロックを遅延描画するので、スクロールしないと要素が無い

   `--keep-open` で画面を残し、手で同じ操作をすると早い。
3. 製品の不具合なら、ユーザーに再現手順と一緒に報告する（Issue にするかはユーザーに聞く）。
   テスト側の問題なら `smoke.mjs` を直し、もう一度全体を流して確かめる。
4. たまたま 1 回だけ落ちることもある（起動直後の重さなど）。同じチェックを `--only` で流し直し、
   再現するかを見てから判断する。再現しないものを不具合として報告しない。

報告するときは、何項目中いくつ通ったか、落ちた項目とその理由、対象外で確かめていないことを書く。

## チェックを足す・直すとき

`smoke.mjs` の `check(name, title, async () => { ... })` を足す。上から順に流れる。

- 前のチェックの状態に頼らない。`openDoc(name)` で毎回すべてのエディタを閉じてから開き直す。
  ファイルの中身が要るなら、チェックの先頭で `fs.writeFileSync(file(name), …)` して作り直す。
- 保存内容はディスクのファイル（`read(name)`）で確かめる。画面の見た目だけで判断しない。
- 待つときは固定時間の `wait` ではなく、`until('説明', () => 条件)` を使う。
  失敗時の説明がそのままメッセージになる。
- コマンドは `runCommand('表示名')` で実行する。あいまい検索に頼らず、表示名が完全一致する行を選ぶ。
- Webview は入れ子の iframe の中にある。`openDoc` が返すフレーム（`.ProseMirror` を持つもの）に対して操作する。
- キーボードショートカット（`Meta+S` など）は、Webview から VS Code に届かないことがある。
  コマンドパレット経由にする。
- 新しいチェックは、わざと壊した状態（修正前のコミットなど）で落ちることも確かめておく。
  通るだけのチェックは役に立たない。
