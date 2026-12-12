// @vitest-environment jsdom
import { NodeSelection } from "@milkdown/kit/prose/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarkdownEditor } from "../../src/webview/editor";

// vscodeApi.ts は読み込み時に acquireVsCodeApi を呼ぶので、先に用意してから動的に import する。
vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }));
const { createMarkdownEditor } = await import("../../src/webview/editor");
const { removeSelectedMath } = await import("../../src/webview/features/mathRemoval");

let editor: MarkdownEditor;

beforeEach(async () => {
  const root = document.body.appendChild(document.createElement("div"));
  editor = await createMarkdownEditor({ root, onMarkdownChange: () => {} });
});

afterEach(() => document.body.replaceChildren());

/** 最初の数式を選択する（数式をクリックしたときと同じ状態）。 */
function selectMath(): void {
  editor.withView((view) => {
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "math_inline") {
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      }
    });
  });
}

const content = () =>
  editor.withView((view) => {
    const math: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === "math_inline") {
        math.push(String(node.attrs.value));
      }
    });
    return { text: view.state.doc.textContent, math };
  });

describe("文中の数式の解除", () => {
  it("中身を文字として残す", () => {
    editor.setMarkdown("abc $x^2$ def\n");
    selectMath();
    expect(editor.withView((view) => removeSelectedMath(view))).toBe(true);
    expect(content()).toEqual({ text: "abc x^2 def", math: [] });
  });

  it("編集欄で書きかけの内容があれば、それを残す", () => {
    editor.setMarkdown("abc $x^2$ def\n");
    selectMath();
    editor.withView((view) => removeSelectedMath(view, "x^3"));
    expect(content()).toEqual({ text: "abc x^3 def", math: [] });
  });

  it("数式を選択していなければ何もしない", () => {
    editor.setMarkdown("abc $x^2$ def\n");
    expect(editor.withView((view) => removeSelectedMath(view))).toBe(false);
    expect(content()?.math).toEqual(["x^2"]);
  });

  it("値を空にすると、$$ を残さず数式ごと消す。ほかの数式は残す", () => {
    editor.setMarkdown("abc $x^2$ def $y$\n");
    editor.withView((view) => view.dispatch(view.state.tr.setNodeAttribute(5, "value", "")));
    expect(content()).toEqual({ text: "abc  def ", math: ["y"] });
  });
});
