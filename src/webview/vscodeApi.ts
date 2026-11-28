import type { FromWebview, ToWebview } from "../messages";

/**
 * 拡張機能ホストとのメッセージ往復を型付きで包む。
 *
 * `acquireVsCodeApi()` は Webview に1度しか呼べないため、このモジュールが
 * 唯一の窓口になる。送受信の型は ../messages の共有定義を使うので、
 * 片側だけ書き換えるとコンパイルエラーになる。
 *
 * WYSIWYG エディタ（main.ts）と mermaid プレビューパネル（mermaidPreview/main.ts）の
 * 両方のエントリから使う。受信する型はエントリごとに異なるため、onHostMessage の
 * 型引数で指定する。
 */
interface VsCodeApi {
  postMessage(message: FromWebview): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();

export function postToHost(message: FromWebview): void {
  vscodeApi.postMessage(message);
}

/** 拡張機能ホストからのメッセージを購読する。 */
export function onHostMessage<T extends { type: string } = ToWebview>(handler: (message: T) => void): void {
  window.addEventListener("message", (event: MessageEvent) => {
    const message = event.data as T | undefined;
    if (typeof message?.type === "string") {
      handler(message);
    }
  });
}

/**
 * Webview の永続状態（タブを隠して Webview が破棄されても、VSCode を再起動しても残る）。
 * 保存したオブジェクトは WebviewPanelSerializer の復元時にも拡張機能ホストへ渡る。
 */
export function getWebviewState(): Record<string, unknown> {
  const state = vscodeApi.getState();
  return typeof state === "object" && state !== null ? (state as Record<string, unknown>) : {};
}

/** 既存の状態に patch をマージして保存する。値が undefined のキーは取り除く。 */
export function updateWebviewState(patch: Record<string, unknown>): void {
  const next: Record<string, unknown> = { ...getWebviewState(), ...patch };
  for (const key of Object.keys(next)) {
    if (next[key] === undefined) {
      delete next[key];
    }
  }
  vscodeApi.setState(next);
}
