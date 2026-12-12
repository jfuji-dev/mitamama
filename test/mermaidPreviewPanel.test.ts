import { beforeEach, describe, expect, it } from "vitest";
import type * as vscode from "vscode";
import {
  MERMAID_PREVIEW_VIEW_TYPE,
  MermaidPreviewManager,
  buildMermaidPreviewHtml,
  mermaidDiagramId,
} from "../src/mermaidPreviewPanel";
import type { PreviewStyleState } from "../src/previewStyles";
import { __createdPanels, __reset, FakeWebviewPanel, Uri, ViewColumn, window } from "./mocks/vscode";

const STYLE: PreviewStyleState = {
  style: "github",
  colorMode: "light",
  mermaidLook: "handDrawn",
  mermaidLayout: "elk",
  mermaidColorMode: "editor",
  mermaidCopyTheme: "light",
};

function setup() {
  const manager = new MermaidPreviewManager(Uri.file("/ext") as unknown as vscode.Uri, () => STYLE);
  return { manager };
}

const docUri = Uri.file("/workspace/docs/readme.md") as unknown as vscode.Uri;

beforeEach(() => {
  __reset();
});

describe("openPreview", () => {
  it("アクティブなエディタグループに、文書名入りのタイトルでパネルを作る", () => {
    const { manager } = setup();

    manager.openPreview("graph TD; A-->B", docUri);

    expect(window.createWebviewPanel).toHaveBeenCalledTimes(1);
    const [panel] = __createdPanels();
    expect(panel.viewType).toBe(MERMAID_PREVIEW_VIEW_TYPE);
    expect(panel.title).toBe("Mermaid: readme.md");
    expect(panel.viewColumn).toBe(ViewColumn.Active);
    expect(panel.webview.options).toMatchObject({ enableScripts: true });
    expect((panel.webview.options as { localResourceRoots: Uri[] }).localResourceRoots.map((u) => u.path)).toEqual([
      "/ext/dist",
    ]);
  });

  it("文書が分からなければ既定のタイトルにする", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    expect(__createdPanels()[0].title).toBe("Mermaid Diagram");
  });

  it("同じ図を再度開くと、新しいパネルを作らず既存のパネルを前面に出す", () => {
    const { manager } = setup();

    manager.openPreview("graph TD; A-->B", docUri);
    manager.openPreview("graph TD; A-->B", docUri);

    expect(window.createWebviewPanel).toHaveBeenCalledTimes(1);
    expect(__createdPanels()[0].reveal).toHaveBeenCalledTimes(1);
  });

  it("別の図は別のパネルで開く", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    manager.openPreview("graph TD; A-->C");
    expect(__createdPanels()).toHaveLength(2);
  });

  it("閉じたパネルの図は新しいパネルで開き直す", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    __createdPanels()[0].dispose();

    manager.openPreview("graph TD; A-->B");

    expect(__createdPanels()).toHaveLength(2);
  });
});

describe("deserializeWebviewPanel", () => {
  it("保存されたソースからパネルを復元し、以後は重複して開かない", async () => {
    const { manager } = setup();
    const panel = new FakeWebviewPanel(MERMAID_PREVIEW_VIEW_TYPE, "Mermaid: readme.md", ViewColumn.One, {});

    await manager.deserializeWebviewPanel(panel as unknown as vscode.WebviewPanel, {
      mermaidSource: "graph TD; A-->B",
    });

    expect(panel.webview.html).toContain("graph TD; A--&gt;B");
    manager.openPreview("graph TD; A-->B");
    expect(window.createWebviewPanel).not.toHaveBeenCalled();
    expect(panel.reveal).toHaveBeenCalledTimes(1);
  });

  it("ソースが無ければエラー表示にする", async () => {
    const { manager } = setup();
    const panel = new FakeWebviewPanel(MERMAID_PREVIEW_VIEW_TYPE, "Mermaid", ViewColumn.One, {});

    await manager.deserializeWebviewPanel(panel as unknown as vscode.WebviewPanel, undefined);

    expect(panel.webview.html).toContain("Could not restore the mermaid diagram preview.");
    expect(panel.webview.html).not.toContain("<script");
  });
});

describe("パネルへの配信とコマンド", () => {
  it("broadcastPreviewStyle は開いている全パネルへ送り、閉じたパネルには送らない", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    manager.openPreview("graph TD; A-->C");
    const [first, second] = __createdPanels();
    second.dispose();

    manager.broadcastPreviewStyle(STYLE);

    expect(first.posted).toEqual([{ type: "setPreviewStyle", ...STYLE }]);
    expect(second.posted).toEqual([]);
  });

  it("resetPanZoom は ID 指定のパネル、無指定ならアクティブなパネルへ送る", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    manager.openPreview("graph TD; A-->C");
    const [first, second] = __createdPanels();

    manager.resetPanZoom({ mermaidPreviewId: mermaidDiagramId("graph TD; A-->B") });
    expect(first.posted).toEqual([{ type: "resetPanZoom" }]);
    expect(second.posted).toEqual([]);

    // 最後に開いたパネルがアクティブ。タブを切り替えるとアクティブが変わる。
    manager.resetPanZoom();
    expect(second.posted).toEqual([{ type: "resetPanZoom" }]);
    first.setActive(true);
    manager.resetPanZoom();
    expect(first.posted).toHaveLength(2);
  });

  it("sourceFor は WYSIWYG 側から渡されたソースを優先し、無ければパネルのソースを返す", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");

    expect(manager.sourceFor({ mermaidSource: "sequenceDiagram" })).toBe("sequenceDiagram");
    expect(manager.sourceFor({ mermaidPreviewId: mermaidDiagramId("graph TD; A-->B") })).toBe("graph TD; A-->B");
    expect(manager.sourceFor()).toBe("graph TD; A-->B");
    expect(manager.sourceFor({ mermaidPreviewId: "unknown" })).toBeUndefined();
  });

  it("dispose で全パネルを閉じる", () => {
    const { manager } = setup();
    manager.openPreview("graph TD; A-->B");
    manager.openPreview("graph TD; A-->C");

    manager.dispose();

    expect(__createdPanels().every((panel) => panel.disposed)).toBe(true);
    expect(manager.sourceFor()).toBeUndefined();
  });
});

describe("buildMermaidPreviewHtml", () => {
  function build(source = "graph TD; A-->B") {
    return buildMermaidPreviewHtml({
      webview: {
        cspSource: "https://webview.test",
        asWebviewUri: (uri: Uri) => `https://webview.test${uri.path}`,
      } as unknown as vscode.Webview,
      extensionUri: Uri.file("/ext") as unknown as vscode.Uri,
      id: "abc123",
      source,
      previewStyle: STYLE,
    });
  }

  it("script の nonce が CSP と一致し、バンドル済みの mermaidPreview.js / .css を読み込む", () => {
    const html = build();
    const nonce = /<script[^>]* nonce="([^"]+)"/.exec(html)?.[1];
    expect(nonce).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(html).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic'`);
    expect(html).toContain('src="https://webview.test/ext/dist/mermaidPreview.js"');
    expect(html).toContain('href="https://webview.test/ext/dist/mermaidPreview.css"');
  });

  it("ソースは HTML エスケープして埋め込む", () => {
    const html = build('graph TD; A["</pre><script>alert(1)</script>"]');
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;/pre&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("プレビュー状態と context メニュー用の情報を body の data 属性に持たせる", () => {
    const html = build();
    expect(html).toContain('data-mermaid-look="handDrawn" data-mermaid-layout="elk" data-mermaid-color-mode="editor" data-mermaid-copy-theme="light"');
    const context = /data-vscode-context="([^"]+)"/.exec(html)?.[1].replace(/&quot;/g, '"');
    expect(JSON.parse(context!)).toEqual({ preventDefaultContextMenuItems: true, mermaidPreviewId: "abc123" });
  });
});

describe("mermaidDiagramId", () => {
  it("同じソースは同じ ID、違うソースは違う ID になる", () => {
    expect(mermaidDiagramId("graph TD; A-->B")).toBe(mermaidDiagramId("graph TD; A-->B"));
    expect(mermaidDiagramId("graph TD; A-->B")).not.toBe(mermaidDiagramId("graph TD; A-->C"));
  });
});
