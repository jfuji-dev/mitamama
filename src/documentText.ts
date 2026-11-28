import type * as vscode from "vscode";

/**
 * 改行を LF に揃えた本文。
 *
 * Webview（Milkdown の serializer）は常に LF で本文を返すが、CRLF の文書に
 * applyEdit すると VSCode が改行を CRLF に変換して書き込む。getText() をそのまま
 * 比べると自分の編集を「外部からの変更」と誤認して setText を送り返し、
 * Webview 側で全文置換が走ってカーソルが末尾へ飛んだりメニューが閉じたりする。
 * そのため Webview とのやり取り・比較はすべて LF 基準で行う（ファイル自体の
 * 改行コードは VSCode が文書の EOL 設定に従って保つ）。
 */
export function getLfText(document: vscode.TextDocument): string {
  return document.getText().replace(/\r\n/g, "\n");
}
