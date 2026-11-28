import { L10N_ELEMENT_ID } from "../messages";

/**
 * Webview 側の UI 文言の翻訳。
 *
 * Webview からは `vscode.l10n` を使えないので、拡張機能ホストが現在の表示言語の
 * 翻訳バンドル（`vscode.l10n.bundle`）を HTML に JSON として埋め込み
 * （webviewHtml.ts の buildL10nScript）、ここで読む。キーは英語の原文で、
 * 翻訳が無い言語（英語を含む）では原文をそのまま使う。`{0}` などの差し込みは
 * `vscode.l10n.t` と同じ書式。
 */


let bundle: Record<string, string> | undefined;

function loadBundle(): Record<string, string> {
  if (bundle) {
    return bundle;
  }
  bundle = {};
  const text = document.getElementById(L10N_ELEMENT_ID)?.textContent;
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        bundle = parsed as Record<string, string>;
      }
    } catch {
      // 壊れたバンドルは無視して原文（英語）で表示する。
    }
  }
  return bundle;
}

export function t(message: string, ...args: Array<string | number>): string {
  const translated = loadBundle()[message] ?? message;
  return translated.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** テスト用: 次の t() 呼び出しでバンドルを読み直させる。 */
export function resetL10nForTest(): void {
  bundle = undefined;
}
