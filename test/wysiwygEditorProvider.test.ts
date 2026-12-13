import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { chooseExportTarget, renderExportHtml } from "../src/htmlExport";
import { linkExistingImage, saveUploadedImage } from "../src/imageStore";
import { findBrowser, pdfPageCss, printableWidthPx, printHtmlToPdf } from "../src/pdfExport";
import type { FromWebview, ToWebview } from "../src/messages";
import { WysiwygEditorProvider } from "../src/wysiwygEditorProvider";
import {
  __fireConfigurationChange,
  __fireTextDocumentChange,
  __getConfig,
  __reset,
  __setColorTheme,
  __setConfig,
  ColorThemeKind,
  env,
  Uri,
  window,
  workspace,
  type WorkspaceEdit,
} from "./mocks/vscode";

vi.mock("../src/imageStore", () => ({ linkExistingImage: vi.fn(), saveUploadedImage: vi.fn() }));
vi.mock("../src/htmlExport", () => ({
  chooseExportTarget: vi.fn(),
  renderExportHtml: vi.fn(),
  readExtensionStyleSheet: vi.fn(),
}));
vi.mock("../src/pdfExport", () => ({
  findBrowser: vi.fn(),
  pdfPageCss: vi.fn(),
  printableWidthPx: vi.fn(),
  printHtmlToPdf: vi.fn(),
}));

/** VSCode の TextDocument の代わり。applyEdit で本文を書き換え、変更イベントを発火する。 */
function createDocument(fsPath: string, initialText: string, eol: "\n" | "\r\n" = "\n") {
  let text = initialText;
  const document = {
    uri: Uri.file(fsPath),
    getText: () => text,
    get lineCount() {
      return text.split("\n").length;
    },
    lineAt: (line: number) => ({ range: { end: { line, character: text.split("\n")[line].length } } }),
    save: vi.fn(async () => true),
    /** 外部（テキストエディタ側など）からの変更を模す。 */
    setTextExternally(next: string) {
      text = next;
      __fireTextDocumentChange(document);
    },
  };
  workspace.applyEdit.mockImplementation(async (edit: WorkspaceEdit) => {
    for (const { uri, text: next } of edit.replacements) {
      if (uri.toString() === document.uri.toString()) {
        // 実際の VSCode と同じく、挿入された改行は文書の EOL に揃えられる。
        text = next.replace(/\r?\n/g, eol);
        __fireTextDocumentChange(document);
      }
    }
    return true;
  });
  return document;
}

function createPanel() {
  let receive: ((message: FromWebview) => Promise<void>) | undefined;
  let dispose: (() => void) | undefined;
  const posted: ToWebview[] = [];
  const panel = {
    webview: {
      options: {},
      html: "",
      cspSource: "https://webview.test",
      asWebviewUri: (uri: Uri) => uri,
      postMessage: vi.fn(async (message: ToWebview) => {
        posted.push(message);
        return true;
      }),
      onDidReceiveMessage: (handler: (message: FromWebview) => Promise<void>) => {
        receive = handler;
        return { dispose() {} };
      },
    },
    onDidDispose: (handler: () => void) => {
      dispose = handler;
      return { dispose() {} };
    },
  };
  return {
    panel,
    posted,
    /** Webview からのメッセージを送り、ハンドラの処理完了を待つ。 */
    send: (message: FromWebview) => receive!(message),
    dispose: () => dispose!(),
  };
}

function setup(text = "# Hello\n", eol: "\n" | "\r\n" = "\n") {
  const context = { extensionUri: Uri.file("/ext"), subscriptions: [] as { dispose(): void }[] };
  const mermaidPreviews = { openPreview: vi.fn(), broadcastPreviewStyle: vi.fn() };
  const provider = new WysiwygEditorProvider(context as unknown as vscode.ExtensionContext, mermaidPreviews);
  const document = createDocument("/workspace/docs/readme.md", text, eol);
  const panel = createPanel();
  provider.resolveCustomTextEditor(
    document as unknown as vscode.TextDocument,
    panel.panel as unknown as vscode.WebviewPanel,
    {} as vscode.CancellationToken,
  );
  const open = (fsPath: string, initial: string) => {
    const other = createPanel();
    provider.resolveCustomTextEditor(
      createDocument(fsPath, initial) as unknown as vscode.TextDocument,
      other.panel as unknown as vscode.WebviewPanel,
      {} as vscode.CancellationToken,
    );
    return other;
  };
  return { provider, document, mermaidPreviews, ...panel, open };
}

beforeEach(() => {
  __reset();
});

describe("resolveCustomTextEditor", () => {
  it("Webview のスクリプトを有効にし、HTML を設定する", () => {
    const { panel } = setup();
    expect(panel.webview.options).toMatchObject({ enableScripts: true });
    expect(panel.webview.html).toContain('<div id="app"></div>');
  });

  it("ワークスペース外のファイルは docDir をリソースルートにする", () => {
    const { panel } = setup();
    const roots = (panel.webview.options as { localResourceRoots: Uri[] }).localResourceRoots;
    expect(roots.map((uri) => uri.path)).toEqual(["/ext", "/workspace/docs"]);
  });
});

describe("本文の同期", () => {
  it("ready で現在の本文を送る", async () => {
    const { send, posted } = setup("# Hello\n");
    await send({ type: "ready" });
    expect(posted).toEqual([{ type: "setText", text: "# Hello\n" }]);
  });

  it("edit で本文を置き換え、自分の変更は Webview へ送り返さない", async () => {
    const { send, posted, document } = setup("# Hello\n");

    await send({ type: "edit", text: "# Hello\n\nworld\n" });

    expect(workspace.applyEdit).toHaveBeenCalledTimes(1);
    expect(document.getText()).toBe("# Hello\n\nworld\n");
    expect(posted).toEqual([]);
  });

  it("edit の本文が現在と同じなら applyEdit しない", async () => {
    const { send } = setup("# Hello\n");
    await send({ type: "edit", text: "# Hello\n" });
    expect(workspace.applyEdit).not.toHaveBeenCalled();
  });

  it("edit の置換範囲は文書全体", async () => {
    const { send } = setup("line1\nline22\n末尾");
    await send({ type: "edit", text: "x" });

    const edit = workspace.applyEdit.mock.calls[0][0];
    expect(edit.replacements[0].range).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 2, character: 2 },
    });
  });

  it("速い連続入力で edit が重なっても、古い本文を Webview へ送り返さない", async () => {
    const { send, posted, document } = setup("");
    // 実際の VSCode の applyEdit はメインプロセスとの往復を挟むため、変更イベントは
    // 非同期に届く。その間に次の edit が届く状況を再現する。
    workspace.applyEdit.mockImplementation(async (edit: WorkspaceEdit) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const { text: next } of edit.replacements) {
        document.setTextExternally(next);
      }
      return true;
    });

    await Promise.all([send({ type: "edit", text: "a" }), send({ type: "edit", text: "ab" })]);

    expect(document.getText()).toBe("ab");
    expect(posted).toEqual([]);
  });

  it("適用待ちの edit はまとめて最新の本文だけを書き込む", async () => {
    const { send, document } = setup("");
    const applied: string[] = [];
    workspace.applyEdit.mockImplementation(async (edit: WorkspaceEdit) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (const { text: next } of edit.replacements) {
        applied.push(next);
        document.setTextExternally(next);
      }
      return true;
    });

    const first = send({ type: "edit", text: "a" });
    // "a" の applyEdit が始まってから、その完了前に続きが届く。
    await vi.waitFor(() => expect(workspace.applyEdit).toHaveBeenCalledTimes(1));
    await Promise.all([first, send({ type: "edit", text: "ab" }), send({ type: "edit", text: "abc" })]);

    expect(applied).toEqual(["a", "abc"]);
    expect(document.getText()).toBe("abc");
  });

  it("外部からの変更は Webview へ送る", async () => {
    const { posted, document } = setup("# Hello\n");
    document.setTextExternally("# Changed\n");
    expect(posted).toEqual([{ type: "setText", text: "# Changed\n" }]);
  });

  it("Webview の編集後に外部で別の内容へ変わったら送る", async () => {
    const { send, posted, document } = setup("a");
    await send({ type: "edit", text: "b" });
    document.setTextExternally("c");
    expect(posted).toEqual([{ type: "setText", text: "c" }]);
  });

  it("別ファイルの変更は無視する", () => {
    const { posted } = setup();
    __fireTextDocumentChange({ uri: Uri.file("/workspace/docs/other.md") });
    expect(posted).toEqual([]);
  });

  it("パネルを閉じたら変更を送らない", () => {
    const { posted, document, dispose } = setup();
    dispose();
    document.setTextExternally("# Changed\n");
    expect(posted).toEqual([]);
  });

  it("CRLF の文書でも、自分の編集は Webview へ送り返さない", async () => {
    const { send, posted, document } = setup("# Hello\r\n", "\r\n");

    await send({ type: "edit", text: "# Hello\n\nworld\n" });

    expect(document.getText()).toBe("# Hello\r\n\r\nworld\r\n");
    expect(posted).toEqual([]);
  });

  it("CRLF の文書は LF にして Webview へ送り、改行コードだけの差では applyEdit しない", async () => {
    const { send, posted } = setup("# Hello\r\n", "\r\n");

    await send({ type: "ready" });
    await send({ type: "edit", text: "# Hello\n" });

    expect(posted).toEqual([{ type: "setText", text: "# Hello\n" }]);
    expect(workspace.applyEdit).not.toHaveBeenCalled();
  });

  it("save で文書を保存する", async () => {
    const { send, document } = setup();
    await send({ type: "save" });
    expect(document.save).toHaveBeenCalledTimes(1);
  });
});

describe("差分タブへの載せ替え（attach）", () => {
  function attachDiff(options: { readOnly?: boolean; onReady?: () => void }) {
    const { provider } = setup();
    const document = createDocument("/workspace/docs/diff.md", "# Diff\n");
    const panel = createPanel();
    provider.attach(
      panel.panel as unknown as vscode.WebviewPanel,
      () => document as unknown as vscode.TextDocument,
      options,
    );
    return { document, ...panel };
  }

  it("ready で本文を送った直後に onReady を呼ぶ", async () => {
    const order: string[] = [];
    const { send, panel } = attachDiff({ onReady: () => order.push("onReady") });
    panel.webview.postMessage.mockImplementation(async (message: ToWebview) => {
      order.push(message.type);
      return true;
    });
    await send({ type: "ready" });
    expect(order).toEqual(["setText", "onReady"]);
  });

  it("読み取り専用なら編集も保存もしない", async () => {
    const { send, document } = attachDiff({ readOnly: true });
    await send({ type: "edit", text: "changed" });
    await send({ type: "save" });
    expect(workspace.applyEdit).not.toHaveBeenCalled();
    expect(document.save).not.toHaveBeenCalled();
  });

  it("カスタムエディタが開かれたら onDidResolveEditor に文書とパネルを渡す", () => {
    const context = { extensionUri: Uri.file("/ext"), subscriptions: [] as { dispose(): void }[] };
    const provider = new WysiwygEditorProvider(context as unknown as vscode.ExtensionContext, {
      openPreview: vi.fn(),
      broadcastPreviewStyle: vi.fn(),
    });
    const resolved = vi.fn();
    provider.onDidResolveEditor = resolved;
    const document = createDocument("/workspace/docs/readme.md", "# Hello\n");
    const { panel } = createPanel();
    provider.resolveCustomTextEditor(
      document as unknown as vscode.TextDocument,
      panel as unknown as vscode.WebviewPanel,
      {} as vscode.CancellationToken,
    );
    expect(resolved).toHaveBeenCalledWith(document, panel);
  });
});

describe("プレビュースタイル", () => {
  it("正しいスタイルなら設定を更新する", async () => {
    const { send } = setup();
    await send({ type: "setPreviewStyle", style: "github" });
    expect(__getConfig("mitamama.previewStyle")).toBe("github");
  });

  it("不正なスタイルは無視する", async () => {
    const { send } = setup();
    await send({ type: "setPreviewStyle", style: "solarized" });
    expect(__getConfig("mitamama.previewStyle")).toBeUndefined();
  });

  it("setMermaidLook で mermaid の見た目設定を更新する", async () => {
    const { send } = setup();
    await send({ type: "setMermaidLook", look: "handDrawn" });
    expect(__getConfig("mitamama.mermaidLook")).toBe("handDrawn");
  });

  it("不正な見た目は無視する", async () => {
    const { send } = setup();
    await send({ type: "setMermaidLook", look: "bogus" });
    expect(__getConfig("mitamama.mermaidLook")).toBeUndefined();
  });

  it("setMermaidColorMode で mermaid の配色設定を更新し、不正な値は無視する", async () => {
    const { send } = setup();
    await send({ type: "setMermaidColorMode", mode: "bogus" });
    expect(__getConfig("mitamama.mermaidColorMode")).toBeUndefined();
    await send({ type: "setMermaidColorMode", mode: "dark" });
    expect(__getConfig("mitamama.mermaidColorMode")).toBe("dark");
  });

  it("setMermaidLayout で mermaid のレイアウト設定を更新する", async () => {
    const { send } = setup();
    await send({ type: "setMermaidLayout", layout: "elk" });
    expect(__getConfig("mitamama.mermaidLayout")).toBe("elk");
  });

  it("不正なレイアウトは無視する", async () => {
    const { send } = setup();
    await send({ type: "setMermaidLayout", layout: "bogus" });
    expect(__getConfig("mitamama.mermaidLayout")).toBeUndefined();
  });

  it("設定変更で開いている全パネルへ配信する", () => {
    const first = setup();
    const second = first.open("/workspace/docs/other.md", "");

    __setConfig("mitamama.previewStyle", "github");
    __fireConfigurationChange("mitamama.previewStyle");

    const expected = {
      type: "setPreviewStyle",
      style: "github",
      colorMode: "dark",
      mermaidLook: "classic",
      mermaidLayout: "dagre",
      mermaidColorMode: "editor",
    };
    expect(first.posted).toEqual([expected]);
    expect(second.posted).toEqual([expected]);
    // 別タブで開いた mermaid 図にも配信する（パネル数によらず1回）。
    const { type: _type, ...state } = expected;
    expect(first.mermaidPreviews.broadcastPreviewStyle).toHaveBeenCalledTimes(1);
    expect(first.mermaidPreviews.broadcastPreviewStyle).toHaveBeenCalledWith(state);
  });

  it("関係ない設定の変更では配信しない", () => {
    const { posted } = setup();
    __fireConfigurationChange("mitamama.imageFolder", "editor.fontSize");
    expect(posted).toEqual([]);
  });

  it("カラーテーマ変更で配信し、閉じたパネルには送らない", () => {
    const first = setup();
    const second = first.open("/workspace/docs/other.md", "");
    second.dispose();

    __setColorTheme(ColorThemeKind.Light);

    expect(first.posted).toEqual([
      {
        type: "setPreviewStyle",
        style: "default",
        colorMode: "light",
        mermaidLook: "classic",
        mermaidLayout: "dagre",
        mermaidColorMode: "editor",
      },
    ]);
    expect(second.posted).toEqual([]);
  });
});

describe("mermaid 図を別タブで開く", () => {
  it("openMermaidInEditor でソースと文書の URI を渡してプレビューを開く", async () => {
    const { send, mermaidPreviews } = setup();

    await send({ type: "openMermaidInEditor", source: "graph TD; A-->B" });

    expect(mermaidPreviews.openPreview).toHaveBeenCalledTimes(1);
    const [source, uri] = mermaidPreviews.openPreview.mock.calls[0];
    expect(source).toBe("graph TD; A-->B");
    expect(uri.path).toBe("/workspace/docs/readme.md");
  });
});

describe("画像の保存", () => {
  const message = {
    type: "saveImage",
    requestId: "req-1",
    fileName: "photo.png",
    dataUrl: "data:image/png;base64,AAAA",
  } as const;

  it("成功したら requestId 付きで保存先パスを返す", async () => {
    vi.mocked(saveUploadedImage).mockResolvedValue("img/photo.png");
    const { send, posted } = setup();

    await send(message);

    expect(vi.mocked(saveUploadedImage).mock.calls[0][0].path).toBe("/workspace/docs");
    expect(saveUploadedImage).toHaveBeenCalledWith(expect.anything(), "photo.png", message.dataUrl);
    expect(posted).toEqual([{ type: "imageSaved", requestId: "req-1", path: "img/photo.png" }]);
    expect(window.showErrorMessage).not.toHaveBeenCalled();
  });

  it("失敗したらエラーを返し、通知を出す", async () => {
    vi.mocked(saveUploadedImage).mockRejectedValue(new Error("disk full"));
    const { send, posted } = setup();

    await send(message);

    expect(posted).toEqual([{ type: "imageSaveError", requestId: "req-1", message: "disk full" }]);
    expect(window.showErrorMessage).toHaveBeenCalledWith("Failed to save the image: disk full");
  });

  it("既存の画像（linkImage）は、そのパスを同じ形で返す", async () => {
    vi.mocked(linkExistingImage).mockResolvedValue("../assets/a.png");
    const { send, posted } = setup();

    await send({ type: "linkImage", requestId: "req-2", uri: "file:/workspace/assets/a.png" });

    const [docDir, , imageUri] = vi.mocked(linkExistingImage).mock.calls[0];
    expect(docDir.path).toBe("/workspace/docs");
    expect(imageUri.path).toBe("/workspace/assets/a.png");
    expect(posted).toEqual([{ type: "imageSaved", requestId: "req-2", path: "../assets/a.png" }]);
  });
});

describe("画像の保存先フォルダの設定", () => {
  it("入力値を正規化して保存する", async () => {
    window.showInputBox.mockResolvedValue("  assets\\images\\ ");
    const { send } = setup();

    await send({ type: "configureImageFolder" });

    expect(window.showInputBox).toHaveBeenCalledWith(expect.objectContaining({ value: "img" }));
    expect(__getConfig("mitamama.imageFolder")).toBe("assets/images");
  });

  it("キャンセルしたら何もしない", async () => {
    window.showInputBox.mockResolvedValue(undefined);
    const { send } = setup();

    await send({ type: "configureImageFolder" });

    expect(__getConfig("mitamama.imageFolder")).toBeUndefined();
  });
});

describe("HTML / PDF として書き出す", () => {
  const snapshot = { bodyHtml: "<p>x</p>", styleSheets: [], htmlStyle: "", bodyAttributes: {} };

  beforeEach(() => {
    vi.mocked(renderExportHtml).mockResolvedValue("<html>doc</html>");
    vi.mocked(findBrowser).mockReturnValue("C:/Edge/msedge.exe");
    vi.mocked(pdfPageCss).mockReturnValue("@page { size: A4; }");
    vi.mocked(printableWidthPx).mockImplementation((pageSize) => (pageSize === "Letter" ? 702 : 680));
    vi.mocked(printHtmlToPdf).mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    // 書き込み先は架空のパスなので、実ファイルには書かない
    workspace.fs.writeFile.mockImplementation(async () => {});
  });

  /** export を送り、拡張が Webview に出した requestExportSnapshot の requestId を返す。 */
  async function startExport(ctx: ReturnType<typeof setup>, format: "html" | "pdf") {
    const done = ctx.send({ type: "export", format });
    await vi.waitFor(() => expect(ctx.posted.some((m) => m.type === "requestExportSnapshot")).toBe(true));
    const request = ctx.posted.find((m) => m.type === "requestExportSnapshot") as { requestId: string };
    return { done, requestId: request.requestId };
  }

  it("HTML: 保存先を選ばせ、Webview から取り出した本文を書き出して、ブラウザで開けるようにする", async () => {
    const target = Uri.file("/workspace/docs/readme.html");
    vi.mocked(chooseExportTarget).mockResolvedValue(target as unknown as vscode.Uri);
    window.showInformationMessage.mockResolvedValue("Open in Browser");
    const ctx = setup();

    const { done, requestId } = await startExport(ctx, "html");
    await ctx.send({ type: "exportSnapshot", requestId, snapshot });
    await done;

    expect(vi.mocked(chooseExportTarget).mock.calls[0][1]).toBe("html");
    const options = vi.mocked(renderExportHtml).mock.calls[0][0];
    expect(options.documentUri.path).toBe("/workspace/docs/readme.md");
    expect(options.snapshot).toEqual(snapshot);
    expect(options.extraCss).toBeUndefined();
    expect(printHtmlToPdf).not.toHaveBeenCalled();
    expect(new TextDecoder().decode(workspace.fs.writeFile.mock.calls[0][1])).toBe("<html>doc</html>");
    expect(env.openExternal).toHaveBeenCalledWith(target);
  });

  it("PDF: 見つけたブラウザで、用紙サイズを足した HTML を印刷して書き出す", async () => {
    const target = Uri.file("/workspace/docs/readme.pdf");
    vi.mocked(chooseExportTarget).mockResolvedValue(target as unknown as vscode.Uri);
    window.showInformationMessage.mockResolvedValue("Open");
    const ctx = setup();

    const { done, requestId } = await startExport(ctx, "pdf");
    await ctx.send({ type: "exportSnapshot", requestId, snapshot });
    await done;

    expect(vi.mocked(renderExportHtml).mock.calls[0][0].extraCss).toBe("@page { size: A4; }");
    expect(printHtmlToPdf).toHaveBeenCalledWith({ browserPath: "C:/Edge/msedge.exe", html: "<html>doc</html>" });
    expect(workspace.fs.writeFile.mock.calls[0][0]).toBe(target);
    expect(window.showInformationMessage).toHaveBeenCalledWith("Exported as PDF: readme.pdf", "Open");
    expect(env.openExternal).toHaveBeenCalledWith(target);
  });

  it("書き出しの配色を形式ごとの設定から Webview に伝える（既定はライト）", async () => {
    __setConfig("mitamama.pdf.colorMode", "dark");
    vi.mocked(chooseExportTarget).mockResolvedValue(Uri.file("/workspace/docs/readme.pdf") as unknown as vscode.Uri);
    const ctx = setup();

    const html = await startExport(ctx, "html");
    await ctx.send({ type: "exportSnapshot", requestId: html.requestId, snapshot });
    await html.done;
    ctx.posted.length = 0;
    const pdf = await startExport(ctx, "pdf");
    await ctx.send({ type: "exportSnapshot", requestId: pdf.requestId, snapshot });
    await pdf.done;

    const requests = vi
      .mocked(ctx.panel.webview.postMessage)
      .mock.calls.map(([message]) => message)
      .filter((message) => message.type === "requestExportSnapshot");
    expect(requests.map((message) => "colorMode" in message && message.colorMode)).toEqual(["light", "dark"]);
  });

  it("印刷したときの本文の幅を、PDF の用紙サイズから Webview に伝える（HTML でも同じ）", async () => {
    __setConfig("mitamama.pdf.pageSize", "Letter");
    vi.mocked(chooseExportTarget).mockResolvedValue(Uri.file("/workspace/docs/readme.html") as unknown as vscode.Uri);
    const ctx = setup();

    const html = await startExport(ctx, "html");
    await ctx.send({ type: "exportSnapshot", requestId: html.requestId, snapshot });
    await html.done;

    expect(printableWidthPx).toHaveBeenCalledWith("Letter");
    const request = ctx.posted.find((message) => message.type === "requestExportSnapshot");
    expect(request && "printWidth" in request && request.printWidth).toBe(702);
  });

  it("PDF: ブラウザが見つからなければ、保存先を選ばせる前に案内し、HTML での書き出しに切り替えられる", async () => {
    vi.mocked(findBrowser).mockReturnValue(undefined);
    window.showErrorMessage.mockResolvedValueOnce("Export as HTML Instead" as never);
    vi.mocked(chooseExportTarget).mockResolvedValue(undefined);
    const ctx = setup();

    await ctx.send({ type: "export", format: "pdf" });

    expect(vi.mocked(window.showErrorMessage).mock.calls[0][0]).toContain("mitamama.pdf.browserPath");
    expect(vi.mocked(chooseExportTarget).mock.calls.map((call) => call[1])).toEqual(["html"]);
  });

  it("PDF: 設定したブラウザが見つからなければ、そのパスを示す", async () => {
    __setConfig("mitamama.pdf.browserPath", "D:/nowhere/chrome.exe");
    vi.mocked(findBrowser).mockReturnValue(undefined);
    const ctx = setup();

    await ctx.send({ type: "export", format: "pdf" });

    expect(findBrowser).toHaveBeenCalledWith("D:/nowhere/chrome.exe");
    expect(vi.mocked(window.showErrorMessage).mock.calls[0][0]).toBe(
      "The browser set in mitamama.pdf.browserPath was not found: D:/nowhere/chrome.exe",
    );
    expect(chooseExportTarget).not.toHaveBeenCalled();
  });

  it("PDF: 印刷に失敗したらエラーを通知し、何も書かない", async () => {
    vi.mocked(chooseExportTarget).mockResolvedValue(Uri.file("/workspace/docs/readme.pdf") as unknown as vscode.Uri);
    vi.mocked(printHtmlToPdf).mockRejectedValue(new Error("crashed"));
    const ctx = setup();

    const { done, requestId } = await startExport(ctx, "pdf");
    await ctx.send({ type: "exportSnapshot", requestId, snapshot });
    await done;

    expect(window.showErrorMessage).toHaveBeenCalledWith("Failed to export as PDF: crashed");
    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
  });

  it("保存先の選択をキャンセルしたら、本文を取り出しもしない", async () => {
    vi.mocked(chooseExportTarget).mockResolvedValue(undefined);
    const ctx = setup();

    await ctx.send({ type: "export", format: "html" });

    expect(ctx.posted.some((m) => m.type === "requestExportSnapshot")).toBe(false);
    expect(window.showInformationMessage).not.toHaveBeenCalled();
  });

  it("Webview 側で失敗したらエラーを通知する", async () => {
    vi.mocked(chooseExportTarget).mockResolvedValue(Uri.file("/workspace/docs/readme.html") as unknown as vscode.Uri);
    const ctx = setup();

    const { done, requestId } = await startExport(ctx, "html");
    await ctx.send({ type: "exportSnapshotError", requestId, message: "boom" });
    await done;

    expect(renderExportHtml).not.toHaveBeenCalled();
    expect(window.showErrorMessage).toHaveBeenCalledWith("Failed to export as HTML: boom");
  });

  it("応答の前にパネルが閉じられたら待つのをやめる", async () => {
    vi.mocked(chooseExportTarget).mockResolvedValue(Uri.file("/workspace/docs/readme.html") as unknown as vscode.Uri);
    const ctx = setup();

    const { done } = await startExport(ctx, "html");
    ctx.dispose();
    await done;

    expect(window.showErrorMessage).toHaveBeenCalledWith("Failed to export as HTML: The editor was closed.");
  });

  it("コマンドパレットから呼ばれても、前面に WYSIWYG エディタがなければ案内だけ出す", async () => {
    const { provider } = setup();

    await provider.exportActiveEditor("pdf");

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      "Open a Markdown file in the WYSIWYG editor to export it.",
    );
    expect(findBrowser).not.toHaveBeenCalled();
  });
});
