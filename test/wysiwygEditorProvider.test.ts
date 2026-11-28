import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { saveUploadedImage } from "../src/imageStore";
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
  Uri,
  window,
  workspace,
  type WorkspaceEdit,
} from "./mocks/vscode";

vi.mock("../src/imageStore", () => ({ saveUploadedImage: vi.fn() }));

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
      mermaidCopyTheme: "light",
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
        mermaidCopyTheme: "light",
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
