import type { PreviewStyleState } from "./previewStyles";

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
  | { type: "setMermaidCopyTheme"; theme: string }
  | { type: "saveImage"; requestId: string; fileName: string; dataUrl: string }
  | { type: "configureImageFolder" }
  | { type: "openMermaidInEditor"; source: string }
  | { type: "openLink"; href: string };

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
  | { type: "imageSaveError"; requestId: string; message: string };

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
