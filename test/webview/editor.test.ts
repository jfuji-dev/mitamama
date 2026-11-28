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
