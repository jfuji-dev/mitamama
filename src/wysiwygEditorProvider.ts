import { randomUUID } from "crypto";
import * as path from "path";
import * as vscode from "vscode";
import {
  affectsPreviewStyle,
  getExportColorMode,
  getImageFolder,
  getPdfSettings,
  getPreviewStyleState,
  normalizeImageFolder,
  openPdfBrowserSetting,
  updateImageFolder,
  updateMermaidColorMode,
  updateMermaidLayout,
  updateMermaidLook,
  updatePreviewStyle,
  validateImageFolderInput,
} from "./config";
import { getLfText } from "./documentText";
import { chooseExportTarget, readExtensionStyleSheet, renderExportHtml } from "./htmlExport";
import { findBrowser, pdfPageCss, printableWidthPx, printHtmlToPdf } from "./pdfExport";
import { linkExistingImage, saveUploadedImage } from "./imageStore";
import type { ExportFormat, ExportSnapshot, FromWebview, ToWebview } from "./messages";
import type { MermaidPreviewManager } from "./mermaidPreviewPanel";
import { openLink } from "./openLink";
import {
  isMermaidColorMode,
  isMermaidLayout,
  isMermaidLook,
  isPreviewStyle,
  type ExportColorMode,
} from "./previewStyles";
import { buildWebviewHtml } from "./webviewHtml";

/**
 * `.md` を Webview 上の WYSIWYG エディタで開くプロバイダ。
 *
 * ファイルの中身は普通の TextDocument のままで、こちらは全文テキストを
 * Webview と往復させるだけ。保存・dirty 管理・履歴はすべて VSCode 側の仕組みに乗る。
 *
 * 設定の読み書きは config.ts、画像の保存は imageStore.ts、ホスト HTML の生成は
 * webviewHtml.ts、mermaid 図の別タブ表示は mermaidPreviewPanel.ts、1 画面の差分表示は
 * diffView.ts に委ねてあり、このクラスは同期とメッセージの振り分けだけを持つ。
 */
export class WysiwygEditorProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = "mitamama.editor";

  // 開いている全パネル。設定/テーマ変更の再配信と、HTML 書き出しの対象探しに使う。
  private readonly panels = new Map<vscode.WebviewPanel, AttachedPanel>();

  /**
   * カスタムエディタが開かれるたびに呼ばれる。差分の左右として開かれたことの検出
   * （diffView.ts の SideBySideDiffDetector）に使う。
   */
  onDidResolveEditor: ((document: vscode.TextDocument, panel: vscode.WebviewPanel) => void) | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly mermaidPreviews: Pick<MermaidPreviewManager, "openPreview" | "broadcastPreviewStyle">,
  ) {
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (affectsPreviewStyle(event)) {
          this.broadcastPreviewStyle();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.broadcastPreviewStyle();
      }),
    );
  }

  resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): void {
    this.attach(panel, () => document);
    this.onDidResolveEditor?.(document, panel);
  }

  /**
   * Webview パネルに WYSIWYG エディタを載せ、文書との同期を張る。
   * カスタムエディタのほか、1 画面の差分タブ（diffView.ts）もこれを使う。
   *
   * @param getDocument 同期する文書。差分タブでは VSCode が文書を開き直すことがあるので、
   *   その都度最新のものを返す関数として受け取る。
   * @param options.readOnly Webview からの編集を文書に書き込まない。
   * @param options.onReady Webview の準備ができて本文を渡した直後に呼ばれる。
   */
  attach(
    panel: vscode.WebviewPanel,
    getDocument: () => vscode.TextDocument,
    options: { readOnly?: boolean; onReady?: () => void } = {},
  ): void {
    const initialUri = getDocument().uri;
    const docDir = vscode.Uri.joinPath(initialUri, "..");
    const imageRoot = vscode.workspace.getWorkspaceFolder(initialUri)?.uri ?? docDir;

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        this.context.extensionUri,
        // 相対パス画像を読めるようにする。ワークスペース外のファイルでも
        // 少なくとも同じディレクトリの画像は表示できる。
        imageRoot,
      ],
    };
    panel.webview.html = buildWebviewHtml({
      webview: panel.webview,
      extensionUri: this.context.extensionUri,
      docDir,
      previewStyle: getPreviewStyleState(),
    });

    // HTML 書き出しのため、Webview に描画済みの本文を取り出させる。saveImage と同じく
    // postMessage は一方向なので、requestId で応答と Promise を対応させる。
    const pendingSnapshots = new Map<
      string,
      { resolve: (snapshot: ExportSnapshot) => void; reject: (error: Error) => void }
    >();
    const requestSnapshot = (colorMode: ExportColorMode, printWidth: number): Promise<ExportSnapshot> =>
      new Promise<ExportSnapshot>((resolve, reject) => {
        const requestId = randomUUID();
        const timer = setTimeout(() => {
          pendingSnapshots.delete(requestId);
          reject(new Error(vscode.l10n.t("The editor did not respond.")));
        }, SNAPSHOT_TIMEOUT_MS);
        pendingSnapshots.set(requestId, {
          resolve: (snapshot) => {
            clearTimeout(timer);
            resolve(snapshot);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        this.postMessage(panel, { type: "requestExportSnapshot", requestId, colorMode, printWidth });
      });

    this.panels.set(panel, { getDocument, requestSnapshot });

    // 直近に Webview から受け取った本文。自分が起こした変更を送り返さないための目印。
    let lastFromWebview: string | undefined;

    const changeSub = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== initialUri.toString()) {
        return;
      }
      const text = getLfText(event.document);
      if (text === lastFromWebview) {
        return;
      }
      this.postMessage(panel, { type: "setText", text });
    });
    // Webview から届き、まだ文書に書き込んでいない最新の本文。
    let pendingEditText: string | undefined;
    // applyEdit を 1 つずつ順番に流すための列（"edit" の処理を参照）。
    let editQueue: Promise<void> = Promise.resolve();

    const applyPendingEdit = async (): Promise<void> => {
      const text = pendingEditText;
      pendingEditText = undefined;
      if (text === undefined) {
        // 先に並んだ処理がこの本文もまとめて書き込み済み。
        return;
      }
      const document = getDocument();
      if (text === getLfText(document)) {
        return;
      }
      // applyEdit が起こす onDidChangeTextDocument より先に目印を立てる
      // （後にすると、自分が書いた内容をそのまま Webview へ送り返してしまう）。
      lastFromWebview = text;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, fullRange(document), text);
      await vscode.workspace.applyEdit(edit);
    };

    panel.onDidDispose(() => {
      changeSub.dispose();
      this.panels.delete(panel);
      for (const pending of pendingSnapshots.values()) {
        pending.reject(new Error(vscode.l10n.t("The editor was closed.")));
      }
      pendingSnapshots.clear();
    });

    panel.webview.onDidReceiveMessage(async (message: FromWebview) => {
      switch (message.type) {
        // Webview のスクリプトが読み込まれる前の postMessage は捨てられるので、
        // 初回の本文は Crepe の準備完了を待ってから渡す。
        case "ready":
          this.postMessage(panel, { type: "setText", text: getLfText(getDocument()) });
          options.onReady?.();
          return;

        case "edit": {
          if (options.readOnly) {
            return;
          }
          // applyEdit は非同期なので、速く入力すると前の edit の適用中に次の edit が届く。
          // 並行に applyEdit すると、前の edit の onDidChangeTextDocument が届いた時点で
          // 目印（lastFromWebview）はもう次の本文に書き換わっており、古い本文を
          // 「外部からの変更」と誤認して setText で送り返してしまう。Webview はそれで
          // 本文を丸ごと置き換えるため、その間に打った文字が消える。
          // これを防ぐため edit は 1 つずつ順番に適用し、適用待ちのあいだに届いた
          // edit は最新の本文だけにまとめる（全文置換なので途中の版は不要）。
          pendingEditText = message.text;
          editQueue = editQueue.then(applyPendingEdit).catch((error: unknown) => {
            console.error("Mitamama: failed to apply the edit", error);
          });
          await editQueue;
          return;
        }

        case "save":
          if (!options.readOnly) {
            await getDocument().save();
          }
          return;

        case "setPreviewStyle":
          if (isPreviewStyle(message.style)) {
            // 設定を更新するとこのクラスの onDidChangeConfiguration が発火し、
            // broadcastPreviewStyle() 経由でこのパネルを含む全パネルに反映される。
            await updatePreviewStyle(message.style);
          }
          return;

        case "setMermaidLook":
          // setPreviewStyle と同様、設定の更新は onDidChangeConfiguration 経由で
          // 全パネルに配信される。
          if (isMermaidLook(message.look)) {
            await updateMermaidLook(message.look);
          }
          return;

        case "setMermaidLayout":
          if (isMermaidLayout(message.layout)) {
            await updateMermaidLayout(message.layout);
          }
          return;

        case "setMermaidColorMode":
          if (isMermaidColorMode(message.mode)) {
            await updateMermaidColorMode(message.mode);
          }
          return;

        case "saveImage":
          await this.replyImagePath(panel, message.requestId, () =>
            saveUploadedImage(docDir, message.fileName, message.dataUrl),
          );
          return;

        case "linkImage":
          await this.replyImagePath(panel, message.requestId, () =>
            linkExistingImage(docDir, imageRoot, vscode.Uri.parse(message.uri)),
          );
          return;

        case "configureImageFolder":
          await configureImageFolder(initialUri);
          return;

        case "openMermaidInEditor":
          this.mermaidPreviews.openPreview(message.source, initialUri);
          return;

        case "openLink":
          await openLink(message.href, initialUri, { markdownViewType: WysiwygEditorProvider.viewType });
          return;

        case "export":
          await this.exportDocument(panel, message.format === "pdf" ? "pdf" : "html");
          return;

        case "exportSnapshot":
          pendingSnapshots.get(message.requestId)?.resolve(message.snapshot);
          pendingSnapshots.delete(message.requestId);
          return;

        case "exportSnapshotError":
          pendingSnapshots.get(message.requestId)?.reject(new Error(message.message));
          pendingSnapshots.delete(message.requestId);
          return;
      }
    });
  }

  /**
   * いま前面にある WYSIWYG エディタの本文を書き出す（コマンドパレットから）。
   * 前面になければ案内だけ出す。
   */
  async exportActiveEditor(format: ExportFormat): Promise<void> {
    const panel = [...this.panels.keys()].find((candidate) => candidate.active);
    if (!panel) {
      void vscode.window.showInformationMessage(
        vscode.l10n.t("Open a Markdown file in the WYSIWYG editor to export it."),
      );
      return;
    }
    await this.exportDocument(panel, format);
  }

  /**
   * パネルの描画済みの本文を、保存先を選ばせて HTML または PDF に書き出す。
   * PDF は同じ HTML を PC の Edge / Chrome で印刷して作る（pdfExport.ts）。
   */
  private async exportDocument(panel: vscode.WebviewPanel, format: ExportFormat): Promise<void> {
    const attached = this.panels.get(panel);
    if (!attached) {
      return;
    }
    const pdfSettings = getPdfSettings();
    let browserPath: string | undefined;
    if (format === "pdf") {
      // 保存先を選ばせてから「ブラウザが無い」と言われないよう、先に探しておく。
      browserPath = findBrowser(pdfSettings.browserPath);
      if (!browserPath) {
        await this.reportBrowserNotFound(panel, pdfSettings.browserPath);
        return;
      }
    }
    const documentUri = attached.getDocument().uri;
    const target = await chooseExportTarget(documentUri, format);
    if (!target) {
      return;
    }
    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title:
            format === "pdf" ? vscode.l10n.t("Exporting as PDF...") : vscode.l10n.t("Exporting as HTML..."),
        },
        async () => {
          // 画面外の mermaid 図を描き直すぶん、ここで時間がかかることがある。
          // HTML も、利用者がブラウザから印刷するときに備えて PDF の用紙サイズを基準にする。
          const snapshot = await attached.requestSnapshot(
            getExportColorMode(format),
            printableWidthPx(pdfSettings.pageSize),
          );
          const html = await renderExportHtml({
            documentUri,
            snapshot,
            resolveStyleSheet: (href) => readExtensionStyleSheet(href, panel.webview, this.context.extensionUri),
            extraCss: format === "pdf" ? pdfPageCss(pdfSettings.pageSize) : undefined,
          });
          const bytes =
            format === "pdf"
              ? await printHtmlToPdf({ browserPath: browserPath!, html })
              : new TextEncoder().encode(html);
          await vscode.workspace.fs.writeFile(target, bytes);
        },
      );
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(
        format === "pdf"
          ? vscode.l10n.t("Failed to export as PDF: {0}", errorMessage)
          : vscode.l10n.t("Failed to export as HTML: {0}", errorMessage),
      );
      return;
    }
    const open = format === "pdf" ? vscode.l10n.t("Open") : vscode.l10n.t("Open in Browser");
    const choice = await vscode.window.showInformationMessage(
      format === "pdf"
        ? vscode.l10n.t("Exported as PDF: {0}", path.basename(target.fsPath))
        : vscode.l10n.t("Exported as HTML: {0}", path.basename(target.fsPath)),
      open,
    );
    if (choice === open) {
      await vscode.env.openExternal(target);
    }
  }

  /** PDF の印刷に使うブラウザが見つからなかったとき。HTML での書き出しか、設定を案内する。 */
  private async reportBrowserNotFound(panel: vscode.WebviewPanel, configuredPath: string): Promise<void> {
    const exportHtml = vscode.l10n.t("Export as HTML Instead");
    const openSettings = vscode.l10n.t("Open Settings");
    const choice = await vscode.window.showErrorMessage(
      configuredPath
        ? vscode.l10n.t("The browser set in mitamama.pdf.browserPath was not found: {0}", configuredPath)
        : vscode.l10n.t(
            "Exporting as PDF needs Microsoft Edge, Google Chrome or Chromium. Install one, or set its path in mitamama.pdf.browserPath.",
          ),
      exportHtml,
      openSettings,
    );
    if (choice === exportHtml) {
      await this.exportDocument(panel, "html");
    } else if (choice === openSettings) {
      await openPdfBrowserSetting();
    }
  }

  /**
   * 画像を用意（保存、または既存ファイルの参照）し、本文に書くパスを requestId 付きで Webview へ返す。
   *
   * Webview からの postMessage は一方向で戻り値を返せないため、
   * requestId で Promise（Webview 側の onUpload）と応答を対応させる。
   */
  private async replyImagePath(
    panel: vscode.WebviewPanel,
    requestId: string,
    prepareImage: () => Promise<string>,
  ): Promise<void> {
    try {
      const relativePath = await prepareImage();
      this.postMessage(panel, {
        type: "imageSaved",
        requestId,
        path: relativePath,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.postMessage(panel, {
        type: "imageSaveError",
        requestId,
        message: errorMessage,
      });
      void vscode.window.showErrorMessage(vscode.l10n.t("Failed to save the image: {0}", errorMessage));
    }
  }

  /** 設定変更・テーマ変更があったとき、開いている全パネルへ最新状態を配信する。 */
  private broadcastPreviewStyle(): void {
    const state = getPreviewStyleState();
    for (const panel of this.panels.keys()) {
      this.postMessage(panel, { type: "setPreviewStyle", ...state });
    }
    // 別タブで開いた mermaid 図にも同じ見た目・レイアウトを反映する。
    this.mermaidPreviews.broadcastPreviewStyle(state);
  }

  private postMessage(panel: vscode.WebviewPanel, message: ToWebview): void {
    void panel.webview.postMessage(message);
  }
}

/** パネルごとに覚えておく、同期中の文書と書き出し用の本文の取り出し方。 */
interface AttachedPanel {
  getDocument: () => vscode.TextDocument;
  requestSnapshot: (colorMode: ExportColorMode, printWidth: number) => Promise<ExportSnapshot>;
}

/**
 * Webview が書き出し用の本文を返すまでの上限。画面外の mermaid 図は Webview 側で
 * 1 つずつ描き直す（1 つあたり最大 15 秒）ので、図の多い文書も考えて長めにとる。
 */
const SNAPSHOT_TIMEOUT_MS = 120_000;

/**
 * ハンバーガーメニューの「画像の保存先フォルダ...」から呼ばれる。
 *
 * Webview の iframe には allow-modals が付与されておらず window.prompt() が
 * 機能しないため、拡張機能ホスト側で showInputBox を出す。
 * 入力値は Markdown ファイルからの相対パスとして扱う
 * （絶対パスや `..` を含むものは弾く）。
 */
async function configureImageFolder(documentUri: vscode.Uri): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: vscode.l10n.t("Image Folder"),
    prompt: vscode.l10n.t("Enter a path relative to the Markdown file."),
    value: getImageFolder(documentUri),
    validateInput: validateImageFolderInput,
  });
  if (input === undefined) {
    return;
  }
  await updateImageFolder(normalizeImageFolder(input));
}

function fullRange(document: vscode.TextDocument): vscode.Range {
  const lastLine = document.lineAt(Math.max(document.lineCount - 1, 0));
  return new vscode.Range(new vscode.Position(0, 0), lastLine.range.end);
}
