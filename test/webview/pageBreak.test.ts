// @vitest-environment jsdom
import { Editor, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getMarkdown, replaceAll } from "@milkdown/kit/utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Webview の外側（VSCode ホストと各種 Observer）はテストでは使わないので差し替える。
vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }));
for (const name of ["ResizeObserver", "IntersectionObserver"]) {
  vi.stubGlobal(
    name,
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

// jsdom はレイアウトを持たない。挿入後の focus() でカーソル描画が呼ぶので空を返す。
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const { createMarkdownEditor } = await import("../../src/webview/editor");
const { isPageBreakHtml, insertPageBreak, pageBreakSchema, remarkPageBreakPlugin } = await import(
  "../../src/webview/features/pageBreak"
);
const { docSchemaWithFrontmatter, frontmatterSchema, remarkFrontmatterPlugin } = await import(
  "../../src/webview/features/frontmatter"
);
const { cloneForExport } = await import("../../src/webview/features/exportSnapshot");

type MarkdownEditor = Awaited<ReturnType<typeof createMarkdownEditor>>;

const BREAK = '<div style="break-before: page;"></div>';

let editor: MarkdownEditor;
let changes: string[];
let root: HTMLElement;

beforeEach(async () => {
  changes = [];
  root = document.createElement("div");
  document.body.replaceChildren(root);
  editor = await createMarkdownEditor({
    root,
    onMarkdownChange: (markdown) => changes.push(markdown),
  });
});

/** markdownUpdated は Milkdown 内部で 200ms デバウンスされる。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

const nodeTypes = () =>
  editor.withView((view) => view.state.doc.content.content.map((node) => node.type.name));

/** 先頭の段落に文字を足して、保存される Markdown を返す。 */
async function editAndSave(): Promise<string> {
  editor.withView((view) => view.dispatch(view.state.tr.insertText("追", 1)));
  await settle();
  return changes[changes.length - 1];
}

describe("isPageBreakHtml", () => {
  it.each([
    BREAK,
    '<div style="break-before:page"></div>',
    "<div style='page-break-after: always;'></div>",
    '<DIV STYLE="BREAK-BEFORE: PAGE"> </DIV>',
    '<div style="margin: 0; page-break-after: always"></div>',
  ])("%j は改ページ", (html) => {
    expect(isPageBreakHtml(html)).toBe(true);
  });

  it.each([
    "<div></div>",
    '<div style="break-before: avoid"></div>',
    '<div style="x-break-before: page"></div>',
    '<div style="break-before: page">本文</div>',
    '<div class="a" style="break-before: page"></div>',
    '<span style="break-before: page"></span>',
    `${BREAK}\n本文`,
    `${BREAK}${BREAK}`,
    "<!-- pagebreak -->",
  ])("%j は改ページではない", (html) => {
    expect(isPageBreakHtml(html)).toBe(false);
  });
});

describe("読み込みと保存", () => {
  it.each([BREAK, "<div style='page-break-after: always;'></div>"])(
    "%j を改ページのノードにし、書かれたとおりに保存する",
    async (html) => {
      editor.setMarkdown(`前\n\n${html}\n\n後\n`);
      expect(nodeTypes()).toEqual(["paragraph", "page_break", "paragraph"]);
      expect(await editAndSave()).toBe(`追前\n\n${html}\n\n後\n`);
    },
  );

  it.each([
    `前\n\n> ${BREAK}\n`,
    `前\n\n* ${BREAK}\n`,
    `前 ${BREAK}\n`,
  ])("%j は改ページにせず、そのまま残す", async (markdown) => {
    editor.setMarkdown(markdown);
    expect(root.querySelector('[data-type="page-break"]')).toBeNull();
    expect(await editAndSave()).toContain(BREAK);
  });

  it("編集画面には目印を出す", () => {
    editor.setMarkdown(`前\n\n${BREAK}\n\n後\n`);
    const marker = root.querySelector('[data-type="page-break"]');
    expect(marker?.classList.contains("page-break-marker")).toBe(true);
    expect(marker?.getAttribute("data-label")).toBe("Page break");
  });

  it("書き出しでは要素を残して目印を外す", async () => {
    editor.setMarkdown(`前\n\n${BREAK}\n\n後\n`);
    const clone = await cloneForExport(root, { codeBlocks: new Map() });
    const element = clone.querySelector('[data-type="page-break"]');
    expect(element).not.toBeNull();
    expect(element?.classList.contains("page-break-marker")).toBe(false);
    expect(element?.hasAttribute("data-label")).toBe(false);
  });
});

describe("insertPageBreak", () => {
  // MarkdownEditor は ctx を公開しないので、関係するプラグインだけで組み立てる。
  let milkdown: Awaited<ReturnType<ReturnType<typeof Editor.make>["create"]>>;

  beforeEach(async () => {
    milkdown = await Editor.make()
      .use(commonmark)
      .use(remarkPageBreakPlugin)
      .use(pageBreakSchema)
      .use(docSchemaWithFrontmatter)
      .use(remarkFrontmatterPlugin)
      .use(frontmatterSchema)
      .create();
  });

  const run = () => milkdown.action(insertPageBreak);
  const withView = <T>(fn: (view: EditorView) => T): T => milkdown.action((ctx) => fn(ctx.get(editorViewCtx)));
  const load = (markdown: string) => milkdown.action(replaceAll(markdown));

  /** `/` を打った状態にする: index 番目のテキストブロックの中身を "/" にしてカーソルを後ろに置く。 */
  function typeSlash(index: number): void {
    withView((view) => {
      const blocks: Array<{ from: number; to: number }> = [];
      view.state.doc.descendants((node, pos) => {
        if (node.isTextblock) {
          blocks.push({ from: pos + 1, to: pos + node.nodeSize - 1 });
        }
      });
      const { from, to } = blocks[index];
      const tr = view.state.tr.insertText("/", from, to);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)));
    });
  }

  function typeAndSave(): string {
    withView((view) => view.dispatch(view.state.tr.insertText("次")));
    return milkdown.action(getMarkdown());
  }

  it("段落の間で呼ぶと空行を残さず、次の段落にカーソルを移す", () => {
    load("前\n\n消える\n\n後\n");
    typeSlash(1);
    run();
    expect(typeAndSave()).toBe(`前\n\n${BREAK}\n\n次後\n`);
  });

  it("文書の末尾で呼ぶと、続きを書ける段落が残る", () => {
    load("前\n\n消える\n");
    typeSlash(1);
    run();
    expect(typeAndSave()).toBe(`前\n\n${BREAK}\n\n次\n`);
  });

  it("引用の中で呼ぶと、引用の後ろに入れる", () => {
    load("> 引用\n\n後\n");
    typeSlash(0);
    run();
    const types = withView((view) => view.state.doc.content.content.map((node) => node.type.name));
    expect(types).toEqual(["blockquote", "page_break", "paragraph"]);
    expect(typeAndSave()).toContain(`${BREAK}\n\n次後\n`);
  });
});
