import type { ExportColorMode, PreviewStyleState } from "./previewStyles";

/**
 * 拡張本体と Webview のあいだで流れるメッセージの定義。
 *
 * 両側（`src/wysiwygEditorProvider.ts` と `src/webview/`）から import される
 * 唯一の共有モジュールなので、`vscode` も DOM も参照しないこと。片側だけを
 * 書き換えたときにコンパイルエラーになるよう、送信・受信の両方でこの型を使う。
 */

/** Webview から拡張へ送られてくるメッセージ */
export type FromWebview =
  | { type: "ready" }
  | { type: "edit"; text: string }
  | { type: "save" }
  | { type: "setPreviewStyle"; style: string }
  | { type: "setMermaidLook"; look: string }
  | { type: "setMermaidLayout"; layout: string }
  | { type: "setMermaidColorMode"; mode: string }
  | { type: "saveImage"; requestId: string; fileName: string; dataUrl: string }
  /** エクスプローラーからドロップした画像。saveImage と同じく imageSaved / imageSaveError で応答する。 */
  | { type: "linkImage"; requestId: string; uri: string }
  | { type: "configureImageFolder" }
  | { type: "openMermaidInEditor"; source: string }
  | { type: "openLink"; href: string }
  /** ハンバーガーメニューの「HTML / PDF として書き出す」。実際の書き出しは拡張側が requestExportSnapshot から始める。 */
  | { type: "export"; format: ExportFormat }
  | { type: "exportSnapshot"; requestId: string; snapshot: ExportSnapshot }
  | { type: "exportSnapshotError"; requestId: string; message: string };

/** 拡張から Webview へ送るメッセージ */
export type ToWebview =
  | { type: "setText"; text: string }
  /** 差分表示モード（src/diffViewPanel.ts）で、比較元（元の版）の本文を渡す。 */
  | { type: "setDiffBase"; text: string }
  | { type: "setReadonly"; readonly: boolean }
  /** 差分表示モードで前/次の変更箇所へ移動させる（タイトルバーのボタンとキーボードショートカット）。 */
  | { type: "navigateDiff"; direction: "next" | "previous" }
  | ({ type: "setPreviewStyle" } & PreviewStyleState)
  | { type: "imageSaved"; requestId: string; path: string }
  | { type: "imageSaveError"; requestId: string; message: string }
  /**
   * 描画済みの本文を書き出し用に取り出させる。応答は exportSnapshot / exportSnapshotError。
   * colorMode が "editor" 以外なら、その配色にしたもの（mermaid も描き直す）を返す。
   * printWidth は印刷したときの本文の幅（CSS px）。紙面からはみ出すブロック数式に、
   * 印刷時に縮める倍率を書き込むのに使う。
   */
  | { type: "requestExportSnapshot"; requestId: string; colorMode: ExportColorMode; printWidth: number };

/** 書き出しの形式。 */
export type ExportFormat = "html" | "pdf";

/**
 * HTML 書き出し用に Webview が取り出した、描画済みの本文と見た目の材料。
 * 拡張側（src/htmlExport.ts）がこれを 1 枚の自己完結な HTML に組み立てる。
 */
export interface ExportSnapshot {
  /** `#app` の中身。編集用 UI を取り除き、コードブロックは全行を描画し直したもの。 */
  bodyHtml: string;
  /**
   * 文書に適用されていたスタイルシートを、適用順に並べたもの。
   * Webview から中身を読めない外部シート（拡張の dist/webview.css）は href だけを渡し、
   * 拡張側がディスクから読んで差し込む。
   */
  styleSheets: ({ css: string } | { href: string })[];
  /** `<html>` の style 属性。VSCode のカラーテーマの CSS 変数（--vscode-*）が入っている。 */
  htmlStyle: string;
  /** `<body>` の属性（VSCode のテーマ種別のクラスや、data-preview-style など）。 */
  bodyAttributes: Record<string, string>;
}

/**
 * mermaid 図を別タブで開いたプレビューパネル（src/mermaidPreviewPanel.ts）の
 * Webview へ送るメッセージ。パネル側から拡張へ送るメッセージは無い。
 */
export type ToMermaidPreview =
  | ({ type: "setPreviewStyle" } & PreviewStyleState)
  | { type: "resetPanZoom" };

/** 特定の `type` を持つメッセージだけを取り出すためのヘルパ。 */
export type FromWebviewOf<T extends FromWebview["type"]> = Extract<FromWebview, { type: T }>;

/**
 * 拡張機能ホストが翻訳バンドルを埋め込む `<script type="application/json">` の id。
 * 書き込み側は webviewHtml.ts の buildL10nScript、読み込み側は webview/l10n.ts。
 */
export const L10N_ELEMENT_ID = "mitamama-l10n";
