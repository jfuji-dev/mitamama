import * as path from "path";
import * as vscode from "vscode";
import type { ToMermaidPreview } from "./messages";
import type { PreviewStyleState } from "./previewStyles";
import { buildCsp, buildL10nScript, createNonce, htmlLang } from "./webviewHtml";

/**
 * mermaid 図を専用のタブ（WebviewPanel）で開き、パン・ズームで閲覧できるようにする。
 *
 * VSCode 本体の mermaid-markdown-features 拡張（Chat / Markdown プレビューの
 * 「Open Diagram in Editor」、src/editorManager.ts）と同じ振る舞いに揃えてある:
 *  - 図のソースから内容ベースの ID を作り、同じ図が既に開いていれば新しいタブを
 *    作らずそのタブを前面に出す
 *  - アクティブなエディタグループに開き、非表示時は Webview を破棄する
 *    （retainContextWhenHidden: false。パン・ズーム状態は Webview の setState に
 *    保存して再表示時に復元する）
 *  - WebviewPanelSerializer で VSCode の再起動後もタブを復元する
 *
 * パネルに表示するのは開いた時点のソースのスナップショットで、元の Markdown を
 * 編集しても追従しない（本家と同じ）。
 */
export const MERMAID_PREVIEW_VIEW_TYPE = "mitamama.mermaidPreview";

const DEFAULT_TITLE = "Mermaid Diagram";

/** パネルの Webview が setState に保存する状態。復元時に deserializeWebviewPanel へ渡ってくる。 */
interface MermaidPreviewState {
  mermaidSource?: unknown;
}

/**
 * webview/context メニューから呼ばれるコマンドの引数。
 * VSCode は右クリック位置の祖先要素の `data-vscode-context` をここへ展開して渡す。
 */
export interface MermaidCommandContext {
  /** WYSIWYG エディタ上の mermaid プレビューを右クリックしたとき（features/mermaid.ts が設定）。 */
  mermaidSource?: unknown;
  /** 別タブのプレビューパネルを右クリックしたとき（buildMermaidPreviewHtml が設定）。 */
  mermaidPreviewId?: unknown;
}

interface MermaidPreview {
  readonly id: string;
  readonly panel: vscode.WebviewPanel;
  readonly source: string;
}

export class MermaidPreviewManager implements vscode.WebviewPanelSerializer<MermaidPreviewState> {
  private readonly previews = new Map<string, MermaidPreview>();
  private activeId: string | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly getPreviewStyle: () => PreviewStyleState,
  ) {}

  /** 図を別タブで開く。同じ図のタブが既にあればそれを前面に出す。 */
  openPreview(source: string, documentUri?: vscode.Uri): void {
    const id = mermaidDiagramId(source);
    const existing = this.previews.get(id);
    if (existing) {
      existing.panel.reveal();
      return;
    }

    const title = documentUri ? `Mermaid: ${path.basename(documentUri.path)}` : DEFAULT_TITLE;
    const panel = vscode.window.createWebviewPanel(MERMAID_PREVIEW_VIEW_TYPE, title, vscode.ViewColumn.Active, {
      retainContextWhenHidden: false,
    });
    this.attach(panel, id, source);
    this.activeId = id;
  }

  async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: MermaidPreviewState | undefined): Promise<void> {
    if (typeof state?.mermaidSource !== "string" || !state.mermaidSource) {
      panel.webview.html = buildRestoreErrorHtml();
      return;
    }
    this.attach(panel, mermaidDiagramId(state.mermaidSource), state.mermaidSource);
  }

  /** 設定・カラーテーマの変更を開いている全パネルへ配信する。 */
  broadcastPreviewStyle(state: PreviewStyleState): void {
    for (const { panel } of this.previews.values()) {
      postMessage(panel, { type: "setPreviewStyle", ...state });
    }
  }

  /** 「パンとズームをリセット」。ctx が無ければアクティブなパネルが対象。 */
  resetPanZoom(ctx?: MermaidCommandContext): void {
    const preview = this.resolve(ctx);
    if (preview) {
      postMessage(preview.panel, { type: "resetPanZoom" });
    }
  }

  /** 「図のソースをコピー」の対象ソース。WYSIWYG 側から渡されたソースを優先する。 */
  sourceFor(ctx?: MermaidCommandContext): string | undefined {
    if (typeof ctx?.mermaidSource === "string") {
      return ctx.mermaidSource;
    }
    return this.resolve(ctx)?.source;
  }

  dispose(): void {
    for (const { panel } of [...this.previews.values()]) {
      panel.dispose();
    }
    this.previews.clear();
  }

  private resolve(ctx?: MermaidCommandContext): MermaidPreview | undefined {
    const id = typeof ctx?.mermaidPreviewId === "string" ? ctx.mermaidPreviewId : this.activeId;
    return id === undefined ? undefined : this.previews.get(id);
  }

  private attach(panel: vscode.WebviewPanel, id: string, source: string): void {
    const distUri = vscode.Uri.joinPath(this.extensionUri, "dist");
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [distUri],
    };
    panel.webview.html = buildMermaidPreviewHtml({
      webview: panel.webview,
      extensionUri: this.extensionUri,
      id,
      source,
      previewStyle: this.getPreviewStyle(),
    });

    const preview: MermaidPreview = { id, panel, source };
    this.previews.set(id, preview);

    panel.onDidChangeViewState((event) => {
      if (event.webviewPanel.active) {
        this.activeId = id;
      }
    });
    panel.onDidDispose(() => {
      // 復元時に同じ図が重複して登録された場合に、後から登録した方を消さないようにする。
      if (this.previews.get(id) === preview) {
        this.previews.delete(id);
      }
      if (this.activeId === id) {
        this.activeId = undefined;
      }
    });
  }
}

/** プレビューパネルのホスト HTML。コントロール類は Webview 側のスクリプトが組み立てる。 */
export function buildMermaidPreviewHtml(options: {
  webview: vscode.Webview;
  extensionUri: vscode.Uri;
  id: string;
  source: string;
  previewStyle: PreviewStyleState;
}): string {
  const { webview, extensionUri, id, source, previewStyle } = options;

  const asset = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts));
  const scriptUri = asset("dist", "mermaidPreview.js");
  const styleUri = asset("dist", "mermaidPreview.css");
  const nonce = createNonce();
  // ブラウザ既定の「切り取り/貼り付け」等は図の閲覧には不要なので、本家同様に消す。
  const vscodeContext = JSON.stringify({ preventDefaultContextMenuItems: true, mermaidPreviewId: id });

  return `<!DOCTYPE html>
<html lang="${htmlLang()}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${buildCsp(webview, nonce)}">
  <link rel="stylesheet" href="${styleUri}">
  <title>${DEFAULT_TITLE}</title>
</head>
<body data-preview-style="${previewStyle.style}" data-color-mode="${previewStyle.colorMode}" data-mermaid-look="${previewStyle.mermaidLook}" data-mermaid-layout="${previewStyle.mermaidLayout}" data-mermaid-color-mode="${previewStyle.mermaidColorMode}" data-mermaid-copy-theme="${previewStyle.mermaidCopyTheme}" data-vscode-context="${escapeHtml(vscodeContext)}">
  <pre class="mermaid-source" hidden>${escapeHtml(source)}</pre>
  <div id="app"></div>
  ${buildL10nScript()}
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

/**
 * 図のソースから内容ベースの ID を作る（本家 editorManager.ts の getWebviewId と同じ計算）。
 * 同じソースは常に同じ ID になるため、同じ図のタブの重複を防げる。
 */
export function mermaidDiagramId(source: string): string {
  let hash = 0;
  for (let i = 0; i < source.length; i++) {
    hash = (hash << 5) - hash + source.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(16);
}

function postMessage(panel: vscode.WebviewPanel, message: ToMermaidPreview): void {
  void panel.webview.postMessage(message);
}

function buildRestoreErrorHtml(): string {
  return `<!DOCTYPE html>
<html lang="${htmlLang()}">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>${DEFAULT_TITLE}</title>
  <style>body { display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }</style>
</head>
<body>
  <p>${escapeHtml(vscode.l10n.t("Could not restore the mermaid diagram preview."))}</p>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
