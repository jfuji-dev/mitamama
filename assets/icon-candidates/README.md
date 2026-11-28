# 拡張機能アイコン案

**採用：案 C**（`option-c-inline-marks.svg`、当初の案 A から変更）。`assets/icon.svg` が採用案のソース、
`assets/icon.png`（256×256）が `package.json` の `icon` から参照される実体。
以下は選定時の記録。

「記法とプレビューを行き来せず、見た目そのままで書ける」という本拡張のコンセプトを
アイコン 1 枚で伝えるための案。すべて 128×128 の SVG（フォント非依存・図形のみ）。

共通のパレット。

| 役割                     | 色        |
| ------------------------ | --------- |
| 背景タイル（グラデ上/下）| `#3A4361` → `#1C2131` |
| 画面・紙面               | `#FFFFFF` |
| レンダリング結果（見出し）| `#3B82F6` |
| Markdown 記法（`#` `**`）| `#F5A524` |
| 本文のダミー行           | `#C9D2E0` |
| テキストキャレット       | `#FF6B4A` |

## 案

| 案 | ファイル | モチーフ |
| -- | -------- | -------- |
| A  | `option-a-screen-heading.svg` | ディスプレイの中で `#` がそのまま見出しバーに化けている。パソコンの画面上で編集している文脈が一番はっきり出る |
| B  | `option-b-merge-panes.svg`    | 左の生 Markdown と右のプレビューが 1 枚のウィンドウに融合。境界は消えかけの破線 |
| C  | `option-c-inline-marks.svg`   | 紙面の中で `**bold**` の記法と太字の見た目が同じ行に同居。ドキュメントが主役 |
| D  | `option-d-md-mark-caret.svg`  | Markdown 公式マーク（M＋下向き矢印）にテキストキャレットを添えた、ブランド直結型 |
| E  | `option-e-eye.svg`            | WYSIWYG（見たまま）を目で直訳。瞳の中にレンダリング済みの文書 |

小さいサイズでの視認性は A・C・D が良く、B は 32px 以下で潰れる。

## プレビューの作り方

SVG をそのままブラウザで開くか、Chromium で PNG に焼く。Chromium はウィンドウが小さいと
ビューポートを勝手に拡大するので、大きめのページに原寸で置いて撮り、あとから縮小する。

```sh
cat > /tmp/shot.html <<'HTML'
<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}
img{position:absolute;top:0;left:0;width:512px;height:512px}</style><img src="icon.svg">
HTML
cp assets/icon.svg /tmp/icon.svg
chromium --headless=new --disable-gpu --hide-scrollbars \
  --default-background-color=00000000 --window-size=700,700 \
  --screenshot=/tmp/raw.png file:///tmp/shot.html
python3 -c "from PIL import Image; \
  Image.open('/tmp/raw.png').crop((0,0,512,512)).resize((256,256), Image.LANCZOS) \
  .save('assets/icon.png', optimize=True)"
```

`assets/icon.svg` を編集したらこの手順で `assets/icon.png` を焼き直す。
Marketplace のアイコンは PNG（128×128 以上）が要件なので、SVG のままでは使えない。
