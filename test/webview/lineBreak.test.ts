// @vitest-environment jsdom
import { TextSelection } from "@milkdown/kit/prose/state";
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

/** markdownUpdated は Milkdown 内部で 200ms デバウンスされる。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

/** `needle` の直後にカーソルを置く。 */
function setCursorAfter(needle: string): void {
  editor.withView((view) => {
    let pos: number | undefined;
    view.state.doc.descendants((node, start) => {
      const index = node.text?.indexOf(needle) ?? -1;
      if (index >= 0) {
        pos = start + index + needle.length;
      }
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos!)));
  });
}

function press(modifier: "shiftKey" | "altKey"): void {
  editor.withView((view) => {
    view.dom.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", [modifier]: true, bubbles: true, cancelable: true }),
    );
  });
}

describe("<br> の往復", () => {
  it.each([
    "a<br>b\n",
    "a<br/>b<br />c\n",
    "a<br>\n",
    "a<br><br>b\n",
    "**a<br>b**\n",
    "# a<br>b\n",
    "| h     |\n| ----- |\n| 1<br>2 |\n",
  ])("%j を編集しても残る", async (markdown) => {
    editor.setMarkdown(markdown);
    // 先頭に段落を足して、本文全体を書き出させる。
    editor.withView((view) => {
      const paragraph = view.state.schema.node("paragraph", null, view.state.schema.text("x"));
      view.dispatch(view.state.tr.insert(0, paragraph));
    });
    await settle();
    const brs = (text: string) => text.match(/<br\s*\/?>/g);
    expect(brs(changes.at(-1)!)).toEqual(brs(markdown));
  });

  it("空行を表す単独の `<br />` は空の段落のまま往復する", async () => {
    editor.setMarkdown("a\n\n<br />\n\nb\n");
    expect(editor.withView((view) => view.state.doc.child(1).content.size)).toBe(0);
    setCursorAfter("b");
    editor.withView((view) => view.dispatch(view.state.tr.insertText("c")));
    await settle();
    expect(changes.at(-1)).toBe("a\n\n<br />\n\nbc\n");
  });
});

describe.each(["shiftKey", "altKey"] as const)("%s + Enter", (modifier) => {
  it("段落では行末の `\\` の改行になる", async () => {
    editor.setMarkdown("ab\n");
    setCursorAfter("a");
    press(modifier);
    await settle();
    expect(changes.at(-1)).toBe("a\\\nb\n");
  });

  it("表のセルでは `<br>` になる", async () => {
    editor.setMarkdown("| h  |\n| -- |\n| ab |\n");
    setCursorAfter("a");
    press(modifier);
    await settle();
    expect(changes.at(-1)).toContain("a<br>b");
  });
});
