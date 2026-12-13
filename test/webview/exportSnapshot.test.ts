// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cloneForExport,
  collectStyleSheets,
  renderPreviewHtml,
  type CodeBlockInfo,
} from "../../src/webview/features/exportSnapshot";

/** Crepe のコードブロックのノードビュー DOM（画面内で描画済みのもの）を、必要な所だけ再現する。 */
function codeBlock(lines: string[], options: { preview?: string; sourceHidden?: boolean } = {}): string {
  const cmLines = lines.map((line) => `<div class="cm-line">${line}</div>`).join("");
  return `
    <div class="milkdown-code-block${options.preview ? " is-code-preview-block" : ""}">
      <div class="tools"><button class="copy-button">Copy</button></div>
      <div class="language-picker"></div>
      <div class="codemirror-host${options.sourceHidden ? " hidden" : ""}">
        <div class="cm-editor"><div class="cm-cursorLayer"></div><div class="cm-content" contenteditable="true">${cmLines}</div></div>
      </div>
      ${options.preview ? `<div class="preview-panel"><div class="preview-label">Preview</div><div class="preview">${options.preview}</div></div>` : ""}
    </div>`;
}

/** 画面外で Crepe がまだ描画していない（またはもう片付けた）コードブロック。 */
function placeholderBlock(source: string): string {
  return `<div class="milkdown-code-block"><pre class="milkdown-code-block-placeholder"><code>${source}</code></pre></div>`;
}

function render(html: string): HTMLElement {
  document.body.innerHTML = `<div id="app"><div class="milkdown"><div class="ProseMirror" contenteditable="true">${html}</div><div class="milkdown-block-handle"></div><div class="milkdown-toolbar"></div></div></div>`;
  return document.getElementById("app")!;
}

/** n 番目のコードブロックの DOM に言語と全文を対応させる（ProseMirror の文書から取る代わり）。 */
function codeBlocks(root: HTMLElement, infos: CodeBlockInfo[]): Map<Element, CodeBlockInfo> {
  const elements = root.querySelectorAll(".milkdown-code-block");
  return new Map(infos.map((info, i) => [elements[i], info]));
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("cloneForExport", () => {
  it("編集用の UI と属性を取り除き、元の DOM には触らない", async () => {
    const root = render(
      `<div class="frontmatter">title: x</div><p class="crepe-placeholder" data-placeholder="/">本文</p>`,
    );
    const before = root.innerHTML;

    const clone = await cloneForExport(root, { codeBlocks: new Map() });

    expect(root.innerHTML).toBe(before);
    expect(clone.querySelector(".milkdown-block-handle, .milkdown-toolbar, .frontmatter")).toBeNull();
    expect(clone.querySelector("[contenteditable]")).toBeNull();
    expect(clone.querySelector(".crepe-placeholder")).toBeNull();
    expect(clone.querySelector("p")?.textContent).toBe("本文");
  });

  it("読み込めない画像の表示は書き出しに載せず、画像はそのまま残す", async () => {
    const root = render(
      `<span class="milkdown-image-inline" data-image-error="Cannot load image: ./a.png"><img src="./a.png"></span>`,
    );

    const clone = await cloneForExport(root, { codeBlocks: new Map() });

    expect(clone.querySelector("[data-image-error]")).toBeNull();
    expect(clone.querySelector("img")?.getAttribute("src")).toBe("./a.png");
    expect(root.querySelector("[data-image-error]")).not.toBeNull();
  });

  it("画面内の常時プレビューのブロック（mermaid）は、隠れているソースを除き描画結果だけを残す", async () => {
    const root = render(codeBlock(["graph TD"], { preview: "<svg id='m'></svg>", sourceHidden: true }));
    const renderPreview = vi.fn();

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [{ language: "mermaid", source: "graph TD" }]),
      renderPreview,
    });

    expect(clone.querySelector(".codemirror-host")).toBeNull();
    expect(clone.querySelector(".preview svg#m")).not.toBeNull();
    expect(clone.querySelector(".preview-label")).toBeNull();
    expect(renderPreview).not.toHaveBeenCalled();
  });

  it("画面内の数式・mermaid（描画済み）は renderCode に回さない", async () => {
    const root = render(codeBlock(["x^2"], { preview: "<span class='katex'>x</span>", sourceHidden: true }));
    const renderCode = vi.fn();

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [{ language: "LaTeX", source: "x^2" }]),
      renderCode,
    });

    expect(renderCode).not.toHaveBeenCalled();
    expect(clone.querySelector(".preview .katex")).not.toBeNull();
  });

  it("画面外の mermaid・数式ブロックは描き直し、描画済みと同じ構造のプレビューにする", async () => {
    const root = render(placeholderBlock("graph TD") + placeholderBlock("x^2"));
    const renderPreview = vi.fn(async (language: string) =>
      language === "mermaid" ? '<svg id="mermaid-preview-9"></svg>' : '<span class="katex">x²</span>',
    );

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [
        { language: "mermaid", source: "graph TD" },
        { language: "LaTeX", source: "x^2" },
      ]),
      renderPreview,
    });

    expect(renderPreview.mock.calls).toEqual([
      ["mermaid", "graph TD"],
      ["LaTeX", "x^2"],
    ]);
    const [mermaid, latex] = Array.from(clone.querySelectorAll(".milkdown-code-block"));
    expect(mermaid.classList.contains("is-code-preview-block")).toBe(true);
    expect(mermaid.querySelector(":scope > .preview-panel > .preview > svg#mermaid-preview-9")).not.toBeNull();
    expect(latex.classList.contains("is-code-preview-block")).toBe(true);
    expect(latex.querySelector(".preview .katex")).not.toBeNull();
    expect(clone.querySelector(".milkdown-code-block-placeholder")).toBeNull();
    // 元の DOM は placeholder のまま
    expect(root.querySelectorAll(".milkdown-code-block-placeholder")).toHaveLength(2);
  });

  it("配色を変えて書き出すときは、画面内で描画済みの mermaid も描き直す", async () => {
    const root = render(
      codeBlock(["graph TD"], { preview: "<svg id='old'></svg>", sourceHidden: true }) +
        codeBlock(["const a = 1;"]),
    );
    const renderPreview = vi.fn(async () => '<svg id="light"></svg>');

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [
        { language: "mermaid", source: "graph TD" },
        { language: "ts", source: "const a = 1;" },
      ]),
      renderPreview,
      rerender: (info) => info.language === "mermaid",
    });

    expect(renderPreview.mock.calls).toEqual([["mermaid", "graph TD"]]);
    expect(clone.querySelector("svg#old")).toBeNull();
    expect(clone.querySelector(".is-code-preview-block .preview svg#light")).not.toBeNull();
    expect(clone.querySelector(".cm-line")?.textContent).toBe("const a = 1;");
  });

  it("普通のコードは画面内外を問わず renderCode で描き直す（編集用の表示や欠けた行を残さない）", async () => {
    const root = render(codeBlock(["line 1"]) + placeholderBlock("const a = 1;"));
    const renderCode = vi.fn(async (info: CodeBlockInfo) => {
      const el = document.createElement("div");
      el.className = "export-code";
      el.textContent = info.source;
      return el;
    });

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [
        { language: "ts", source: "line 1\nline 2" },
        { language: "ts", source: "const a = 1;" },
      ]),
      renderPreview: async () => null,
      renderCode,
    });

    expect(renderCode).toHaveBeenCalledTimes(2);
    const blocks = Array.from(clone.querySelectorAll(".milkdown-code-block"));
    expect(blocks.map((b) => b.classList.contains("is-export-code"))).toEqual([true, true]);
    expect(blocks.map((b) => b.querySelector(":scope > .export-code")?.textContent)).toEqual([
      "line 1\nline 2",
      "const a = 1;",
    ]);
    expect(clone.querySelector(".cm-content, .milkdown-code-block-placeholder, .tools")).toBeNull();
  });

  it("描き直したプレビューもサニタイズする", async () => {
    const root = render(placeholderBlock("graph TD"));

    const clone = await cloneForExport(root, {
      codeBlocks: codeBlocks(root, [{ language: "mermaid", source: "graph TD" }]),
      renderPreview: async () => '<svg id="ok"></svg><img src="x" onerror="alert(1)"><script>alert(1)</script>',
    });

    expect(clone.querySelector("svg#ok")).not.toBeNull();
    expect(clone.querySelector("script")).toBeNull();
    expect(clone.querySelector("[onerror]")).toBeNull();
  });
});

describe("renderPreviewHtml（Crepe の renderPreview の呼び出し規約）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("同期的に返された文字列（数式）をそのまま使う", async () => {
    expect(await renderPreviewHtml(() => "<span>x</span>", "latex", "x")).toBe("<span>x</span>");
  });

  it("null はプレビューを持たない言語", async () => {
    expect(await renderPreviewHtml(() => null, "ts", "x")).toBeNull();
  });

  it("非同期（mermaid）はローディング表示を読み飛ばし、図が来るのを待つ", async () => {
    const result = renderPreviewHtml(
      (_language, _content, apply) => {
        setTimeout(() => apply('<div class="mermaid-preview-loading">Loading…</div>'), 0);
        setTimeout(() => apply("<svg></svg>"), 10);
      },
      "mermaid",
      "graph TD",
    );
    expect(await result).toBe("<svg></svg>");
  });

  it("描画が終わらなければ上限で諦める", async () => {
    vi.useFakeTimers();
    const result = renderPreviewHtml(() => undefined, "mermaid", "graph TD", 1000);
    vi.advanceTimersByTime(1000);
    expect(await result).toBeNull();
  });

  it("renderPreview が例外を投げたらプレビューなし", async () => {
    const result = renderPreviewHtml(
      () => {
        throw new Error("boom");
      },
      "mermaid",
      "graph TD",
    );
    expect(await result).toBeNull();
  });
});

describe("collectStyleSheets", () => {
  it("読める <style> は中身を、読めない外部シートは href を、適用順に返す", () => {
    const readable = { cssRules: [{ cssText: "a { color: red; }" }], href: null };
    const crossOrigin = {
      get cssRules(): never {
        throw new DOMException("cross origin", "SecurityError");
      },
      href: "https://ext/dist/webview.css",
    };
    const doc = { styleSheets: [readable, crossOrigin], adoptedStyleSheets: [] } as unknown as Document;

    expect(collectStyleSheets(doc)).toEqual([{ css: "a { color: red; }" }, { href: "https://ext/dist/webview.css" }]);
  });
});
