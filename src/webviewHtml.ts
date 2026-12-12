import * as vscode from "vscode";
import { L10N_ELEMENT_ID } from "./messages";
import type { PreviewStyleState } from "./previewStyles";

/**
 * Webview のホスト HTML を組み立てる。
 *
 * 中身は空の `#app` とバンドル済みの webview.js / webview.css だけで、
 * 実際の UI はすべて Webview 側のスクリプトが構築する。
 */
export function buildWebviewHtml(options: {
  webview: vscode.Webview;
  extensionUri: vscode.Uri;
  /** Markdown ファイルのあるディレクトリ。相対パス画像の解決基点。 */
  docDir: vscode.Uri;
  previewStyle: PreviewStyleState;
}): string {
  const { webview, extensionUri, docDir, previewStyle } = options;

  const asset = (...parts: string[]) =>
    webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts));
  const scriptUri = asset("dist", "webview.js");
  const styleUri = asset("dist", "webview.css");
  // 相対パス画像の解決はこの base href だけで足りる。Markdown 本文や
  // ProseMirror のノード属性には触らないので、往復でパスが壊れない。
  const baseUri = `${webview.asWebviewUri(docDir)}/`;
  const nonce = createNonce();

  return `<!DOCTYPE html>
<html lang="${htmlLang()}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${buildCsp(webview, nonce)}">
  <base href="${baseUri}">
  <link rel="stylesheet" href="${styleUri}">
  <title>Mitamama</title>
</head>
<body data-preview-style="${previewStyle.style}" data-color-mode="${previewStyle.colorMode}" data-mermaid-look="${previewStyle.mermaidLook}" data-mermaid-layout="${previewStyle.mermaidLayout}" data-mermaid-color-mode="${previewStyle.mermaidColorMode}" data-mermaid-copy-theme="${previewStyle.mermaidCopyTheme}">
  <div id="app"></div>
  ${buildL10nScript()}
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

/** `<html lang>` に入れる、VSCode の現在の表示言語。 */
export function htmlLang(): string {
  return vscode.env.language || "en";
}

/**
 * Webview の UI 文言用に、現在の表示言語の翻訳バンドルを JSON として埋め込む。
 * `type="application/json"` は実行されないので CSP の nonce は要らない。
 * 英語（翻訳なし）のときは空オブジェクトになり、Webview 側は原文を使う。
 */
export function buildL10nScript(): string {
  const json = JSON.stringify(vscode.l10n.bundle ?? {}).replace(/</g, "\\u003c");
  return `<script type="application/json" id="${L10N_ELEMENT_ID}">${json}</script>`;
}

export function buildCsp(webview: vscode.Webview, nonce: string): string {
  return [
    `default-src 'none'`,
    `img-src ${webview.cspSource} https: data: blob:`,
    // ProseMirror / Crepe がインラインスタイルを注入するため unsafe-inline が必要
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    // 'strict-dynamic' は、nonce 付きスクリプト（webview.js）自身が
    // import / 動的 import で読み込む先（mermaid の遅延チャンクなど）を
    // 個別に許可リスト化しなくても信頼する仕組み。webview.js 以外の
    // 未署名スクリプトが実行できる余地は増えない。
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
  ].join("; ");
}

export function createNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let nonce = "";
  for (let i = 0; i < 32; i++) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}
