---
name: record-demo
description: README に載せている Mitamama のデモ映像（assets/demo.gif）を撮り直す。設定まっさらの VS Code を別プロファイルで起動し、Playwright で WYSIWYG 編集を自動操作して録画し、ffmpeg で GIF / MP4 に書き出す。「デモ動画を撮り直して」「README の GIF を更新して」「新機能をデモに入れたい」「デモ映像の操作を変えたい」など、デモの録画・撮り直し・シナリオ変更の話が出たら、明示的にこのスキル名を言われなくても使う。
---

# デモ映像の撮り直し

README 冒頭の `assets/demo.gif` を作る手順。録画は [scripts/record.mjs](scripts/record.mjs)、書き出しは [scripts/encode.sh](scripts/encode.sh) が行う。

## 映像の方針（ユーザーの要望）

撮り方を変えるときも、ここは崩さない。過去の撮影で、ユーザーから直接指示されたこと。

- **WYSIWYG エディタだけを表示して編集し、最後に元の Markdown（テキスト）と並べる。** 最初から左右に並べると、何の拡張機能か伝わりにくい。最後に並べることで、普通の `.md` が書けていることを見せる。
- **操作はボタンやメニュー経由で行う。** 太字・斜体は文字を選択して出るツールバーのボタンで付ける。見出し・箇条書き・タスクリスト・mermaid は、ブロックの左に出る「＋」→ メニュー（Text → Heading 2、List → Bullet List / Task List、Advanced → Mermaid）から挿入する。リストの後の見出しは、リストの最後の項目の「＋」から挿入する。リストの 2 項目目以降は Enter で続ける。`##`・`**`・`- ` などの記法やショートカットで書くと、「記法を知らなくても書ける」という売りが伝わらない。
- **mermaid の図をいきなり出さない。** コードを貼り付けて図が一瞬で現れる見せ方は不評だった。ソース表示を開き、1 行書くごとに図が伸びていく様子を見せる。
- **文言は英語。** README が英語で、拡張機能の UI も `--locale=en` で英語になる。
- 長さは 1 分以内（今のシナリオで約 50 秒）。メニュー操作を足すと伸びるので、待ち時間（`insertBelow` の各 `wait` や入力速度）で調整する。

## 前提

- `/Applications/Visual Studio Code.app` がある（別の場所なら環境変数 `VSCODE_PATH` に実行ファイルのパスを入れる）
- `ffmpeg`（無ければ `brew install ffmpeg`）
- 録画用の依存はスキル内だけに入れる。拡張機能本体の `package.json` には足さない:

  ```bash
  npm install --prefix .claude/skills/record-demo/scripts
  ```

ユーザーが普段使っている VS Code には一切触れない。`record.mjs` は一時フォルダに専用のプロファイルとワークスペースを作って、別の VS Code を起動する。

## 手順

1. **拡張機能をビルドする。** 録画する VS Code は `dist/` を読むので、ソースを変えたあとは必ずビルドする。

   ```bash
   npm run build
   ```

2. **録画せずに通しで動かす。** シナリオを変えたときはまずここで確かめる。`--debug` を付けると、要所の画面が `<out>/shot-*.png` に保存される。

   ```bash
   node .claude/skills/record-demo/scripts/record.mjs --no-record --debug --out <作業用フォルダ>/check
   ```

   最後に `result.md`（保存された Markdown）が表示される。余計な `<br />` が混ざっていないか、太字・斜体・`[x]` が意図どおりかを見る。

3. **録画する。**

   ```bash
   node .claude/skills/record-demo/scripts/record.mjs --out <作業用フォルダ>/take
   ```

4. **書き出す。** 冒頭の起動画面と終わりを切り落とし、上端のタイトルバーも切る。

   ```bash
   bash .claude/skills/record-demo/scripts/encode.sh <作業用フォルダ>/take
   ```

5. **`sheet.png` を Read で見て確かめる。** 1 コマ目は WYSIWYG に「Weekly Meeting」だけが出ている状態、最後のコマは左にテキスト・右に WYSIWYG が並んだ状態が正しい。ずれていたら、開始・終了の秒数を指定して書き出し直す（例: `encode.sh <dir> 5.0 50.5`）。切り出し位置がわからないときは、`ffmpeg -ss <秒> -i raw.webm -frames:v 1 x.png` で個別にコマを抜いて探す。ツールチップや分割線のハイライトが映り込んでいないかも見る。

6. **ユーザーに見せる。** `demo.gif` と `demo.mp4` を SendUserFile で送る。OK が出てから `assets/demo.gif` に上書きコピーする。README は `assets/demo.gif` を参照しているので、ファイル名を変えなければ README の修正はいらない。

## シナリオを変えるときの注意（ハマりどころ）

`record.mjs` の本編部分を書き換える。過去につまずいた点:

- **WYSIWYG エディタは入れ子の iframe の中にある。** `page.frames()` から `.ProseMirror` を持つフレームを探して操作する。`frame.locator(...).boundingBox()` はメインウィンドウ基準の座標を返すので、フレームの位置を足し込まない。
- **Webview 内で `Meta+B` などを押すと、VS Code 側に抜けてフォーカスを失うことがある。** その後の入力がすべて消える。ツールバーのボタンを使えば起きない（`[data-toolbar-item="bold"]` など）。
- **ブロックメニュー（「＋」やスラッシュメニュー）は、下に余白が無いと上向きに開き、上のタブが見切れる。** 画面の高さを 1000 にしてあるのはこのため。本文を減らすと、また上向きに開くことがある。
- **空の段落の「＋」から挿入すると、その空段落が `<br />` として残る。** 見出しなど中身のあるブロックの「＋」から挿入する。
- **mermaid ブロックは「常にプレビュー」。** 空のブロックに 1 文字入れるとソースが隠れて、以降の入力が失われる。1 行目を入れたら、すぐにプレビュー切り替えボタン（`.preview-toggle-button`）でソースを表示させる。
- **mermaid のコードを 1 文字ずつ打つと、書きかけの状態ごとにプレビューが赤いエラーになる。** `insertText` で 1 行ずつ入れる。
- **ホバーで出るツールチップ（「Close (⌘W)」など）や分割線の青いハイライトが映り込む。** 操作のたびに `park()` でマウスを右下に逃がす。録画にマウスカーソル自体は映らない。
- **`--user-data-dir` のパスが長いと VS Code が起動しない**（IPC ソケットのパスは 103 文字まで）。一時フォルダ直下の短いパスを使っている。
- 左右に並べるときは、`Split Editor Right` ボタンで分割したあと、左のグループでコマンド「Reopen Editor With Text Editor」を実行する。キーボードの `Meta+\` は効かなかった。
