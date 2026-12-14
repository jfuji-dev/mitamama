// @vitest-environment jsdom
import { TextSelection } from "@milkdown/kit/prose/state";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Webview の外側（VSCode ホストと ResizeObserver）はテストでは使わないので差し替える。
vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

// jsdom には Range の座標計算が無い。ツールバーの表示位置の計算で使われる。
Range.prototype.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const { createMarkdownEditor } = await import("../../src/webview/editor");

type Editor = Awaited<ReturnType<typeof createMarkdownEditor>>;

let editor: Editor;
let changes: string[];

beforeEach(async () => {
  changes = [];
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  editor = await createMarkdownEditor({
    root,
    onMarkdownChange: (markdown) => changes.push(markdown),
  });
});

function cursor(): number | undefined {
  return editor.withView((view) => view.state.selection.from);
}

function setCursor(pos: number): void {
  editor.withView((view) => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  });
}

describe("setMarkdown", () => {
  it("同じ内容が届いたら本文を入れ直さない（カーソルが飛ぶため）", () => {
    editor.setMarkdown("本文です\n");
    setCursor(3);
    editor.setMarkdown("本文です\n");
    expect(cursor()).toBe(3);
  });

  it("外から変わった内容が届いたらカーソルの位置をできるだけ保つ", () => {
    editor.setMarkdown("一行目\n\n二行目\n");
    setCursor(7); // 2 つ目の段落の中ほど
    editor.setMarkdown("一行目\n\n二行目と三行目\n");
    expect(editor.withView((view) => view.state.doc.textContent)).toBe("一行目二行目と三行目");
    expect(cursor()).toBe(7);
  });

  it("流し込んだ内容は編集として送り返さない", async () => {
    editor.setMarkdown("本文です\n");
    // markdownUpdated は Milkdown 内部で 200ms デバウンスされる。
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changes).toEqual([]);
  });
});

/** 段落や見出しの先頭で 1 文字ずつ打つ（入力ルールを通す）。 */
function typeAt(pos: number, text: string): void {
  setCursor(pos);
  editor.withView((view) => {
    for (const ch of text) {
      const { from, to } = view.state.selection;
      const insert = () => view.state.tr.insertText(ch, from, to);
      if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, ch, insert))) {
        view.dispatch(insert());
      }
    }
  });
}

const firstBlock = () =>
  editor.withView((view) => {
    const node = view.state.doc.firstChild!;
    return { type: node.type.name, level: node.attrs.level as number | undefined, text: node.textContent };
  });

describe("見出しのレベル", () => {
  it.each([
    ["# ", 1],
    ["## ", 2],
    ["### ", 3],
    ["###### ", 6],
  ])("見出しの行頭で %j と打つと、今のレベルに関係なく H%i になる", (typed, level) => {
    editor.setMarkdown("## Title\n");
    typeAt(1, typed);
    expect(firstBlock()).toEqual({ type: "heading", level, text: "Title" });
  });

  it("段落の行頭で打つと見出しになる", () => {
    editor.setMarkdown("Title\n");
    typeAt(1, "### ");
    expect(firstBlock()).toEqual({ type: "heading", level: 3, text: "Title" });
  });

  it("7 個以上の # は見出しにしない", () => {
    editor.setMarkdown("Title\n");
    typeAt(1, "####### ");
    expect(firstBlock()).toMatchObject({ type: "paragraph", text: "####### Title" });
  });

  it("ツールバーのボタンで文字を残したまま変わり、同じレベルをもう一度押すと段落に戻る", async () => {
    editor.setMarkdown("## Title\n");
    editor.withView((view) => vi.spyOn(view, "hasFocus").mockReturnValue(true));
    editor.withView((view) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4))));
    await vi.waitFor(() => expect(document.querySelector('[data-toolbar-item="heading-4"]')).not.toBeNull());
    const press = (level: number) =>
      document
        .querySelector(`[data-toolbar-item="heading-${level}"]`)!
        .dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    press(4);
    expect(firstBlock()).toEqual({ type: "heading", level: 4, text: "Title" });
    press(4);
    expect(firstBlock()).toMatchObject({ type: "paragraph", text: "Title" });
  });
});
