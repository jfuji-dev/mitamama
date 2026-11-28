# アーキテクチャ

```
VSCode TextDocument  ←→  拡張本体 (CustomTextEditorProvider)  ←→  Webview (Milkdown Crepe)
       ファイルの真実              全文テキストの往復のみ                  WYSIWYG 描画と編集
```

- ファイルの中身は普通の `.md`。独自のドキュメントモデルや保存経路は持たず、
  ファイル I/O・dirty 管理・履歴は VSCode に任せる。
- Markdown ⇄ リッチ表示の変換は [Milkdown Crepe](https://milkdown.dev/)（ProseMirror + remark）に任せる。
- 本文の同期は全文テキストの送受信だけ。差分同期もカーソル同期もしない。

自前コードの構成。拡張本体（Node）と Webview（ブラウザ）に分かれ、
両者が共有するのは `src/` 直下のメッセージ定義とプレビュースタイル定義だけ。

| フォルダ                      | 役割                                                         |
| ----------------------------- | ------------------------------------------------------------ |
| `src/`                        | 拡張本体（同期・設定・ファイル操作など）と、両者の共有定義   |
| `src/webview/`                | Webview のエントリポイントとエディタ本体、共通部品           |
| `src/webview/features/`       | 機能ごとの追加実装（mermaid・脚注・画像・差分表示など）      |
| `src/webview/styles/`         | スタイルシート（esbuild が1枚に束ねる）                      |
| `src/webview/mermaidPreview/` | mermaid 図のプレビューパネル用 Webview（拡大・移動）         |

## 往復ループをどう防いでいるか

拡張本体と Webview のどちらも「自分が起こした変更が返ってきたら無視する」だけで、
フラグやタイムスタンプによる時間的な抑制は使っていない。

- **拡張本体**: 直近に Webview から受け取った文字列を覚えておき、`onDidChangeTextDocument` の
  内容がそれと一致したら Webview に送り返さない。
- **Webview**: `replaceAll` で流し込んだ直後の `getMarkdown()` を baseline として保持し、
  `markdownUpdated` の内容がそれと一致したら拡張本体に送らない。
  Milkdown の `markdownUpdated` は内部で 200ms デバウンスされるため、
  同期的なフラグでは「自分が流し込んだ結果の発火」を判別できないので内容で突き合わせる。

この baseline 方式には「ファイルを開いただけでは記法の正規化が走らない（dirty にならない）」
という効果もある。元ファイルが `- item` なら baseline も serializer 出力の `* item` になり、
一致するので何も起きない。

## 差分表示の仕組み

VSCode はカスタムエディタで開くファイルの差分を、カスタムエディタを左右に 2 つ並べて表示する
（スクロールは連動せず、差分箇所も示さない）。拡張機能 API には「差分の片側として開かれた」ことを
知る手段が無いため、`src/diffView.ts` が次の条件から判定し、その差分タブを閉じて
1 画面の差分タブ（Webview パネル）に差し替える。

- 短い間隔で、同じエディタグループに、どちらも表示された状態で 2 つ開かれた
- 同じパスの別の文書（`git:` と `file:` のように、スキームやクエリだけが違う）
- グループのアクティブなタブが API に専用の型を持たない（= カスタムエディタの差分）タブ

差分タブの Webview は通常の WYSIWYG エディタと同じもので、元の版（`setDiffBase`）を受け取ると
両方を同じパーサで ProseMirror の文書にし、Milkdown の `computeDocDiff` で差分を取って
デコレーションとして描く。同じパーサを通すので、`-` と `*` のような記法の揺れは差分にならない。

## 相対パス画像

Webview の HTML に `<base href>` としてドキュメントのあるディレクトリの Webview URI を置くだけ。
本文中の相対パス（`./img/a.png` など）はブラウザ側で解決されるので、Markdown 本文にも
ProseMirror のノード属性にも手を加えない（= 往復でパスが壊れない）。
