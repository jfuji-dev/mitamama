// @vitest-environment jsdom
import type { NodeSelection } from "@milkdown/kit/prose/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarkdownEditor } from "../../src/webview/editor";

// vscodeApi.ts は読み込み時に acquireVsCodeApi を呼ぶので、先に用意してから動的に import する。
const postMessage = vi.fn();
vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage, getState: () => undefined, setState: () => {} }));
// jsdom には scrollIntoView も無い。
const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;
// jsdom には DragEvent が無い（Milkdown のアップロード用プラグインが instanceof で見る）。
vi.stubGlobal("DragEvent", class {});
// jsdom はレイアウトを持たないので、フォーカス時のカーソル描画・スクロールが使う API を補う。
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
const { createMarkdownEditor } = await import("../../src/webview/editor");
const { imageUris } = await import("../../src/webview/features/imageDrop");
const { rejectImageUpload, resolveImageUpload } = await import("../../src/webview/features/imageUpload");

let editor: MarkdownEditor;

beforeEach(async () => {
  postMessage.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  editor = await createMarkdownEditor({ root, onMarkdownChange: () => {} });
});

afterEach(() => {
  editor.withView((view) => view.destroy());
  document.body.replaceChildren();
});

/**
 * `text` の先頭（空文字なら最初の空段落の中）に、エクスプローラーから落としたことにする。
 * null なら本文の外。本物と同じく DOM のイベントとして送り、処理したかどうかを返す。
 */
function drop(text: string | null, uris: string[], on?: string, offset = 0): boolean {
  return editor.withView((view) => {
    let pos = -1;
    view.state.doc.descendants((node, at) => {
      if (pos < 0 && node.isTextblock && node.textContent === text) pos = at + 1 + offset;
    });
    // jsdom はレイアウトを持たないので、座標から位置を求める所だけ差し替える。
    vi.spyOn(view, "posAtCoords").mockReturnValue(text === null ? null : { pos, inside: -1 });
    const event = Object.assign(new MouseEvent("drop", { bubbles: true, cancelable: true }), {
      dataTransfer: { getData: (type: string) => (type === "application/vnd.code.uri-list" ? uris.join("\r\n") : "") },
    });
    const target = text === null ? document.body : on ? view.dom.querySelector(on)! : view.dom;
    target.dispatchEvent(event);
    return event.defaultPrevented;
  })!;
}

const requests = () =>
  postMessage.mock.calls.map(([message]) => message as { type: string; requestId: string; uri: string })
    .filter((message) => message.type === "linkImage");

/** 文書の中身を「種類:文字または src」の並びで返す。 */
const outline = () =>
  editor.withView((view) => {
    const items: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name.startsWith("image")) items.push(`${node.type.name}:${node.attrs.src}`);
      else if (node.isTextblock) items.push(`${node.type.name}:${node.textContent}`);
    });
    return items;
  });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("imageUris", () => {
  it("画像の URI だけを取り出す", () => {
    expect(imageUris("# comment\r\nfile:///a/b.PNG\r\nfile:///a/c.md\nfile:///a/%E5%86%99.svg\n")).toEqual([
      "file:///a/b.PNG",
      "file:///a/%E5%86%99.svg",
    ]);
  });
});

describe("エクスプローラーからの画像のドロップ", () => {
  it("ホストが返したパスの画像を、落とした段落の前に入れる", async () => {
    editor.setMarkdown("one\n\ntwo\n");
    expect(drop("two", ["file:///w/a.png", "file:///w/b.png"])).toBe(true);
    expect(requests().map((r) => r.uri)).toEqual(["file:///w/a.png", "file:///w/b.png"]);

    // 応答の順番が前後しても、落とした順に並ぶ
    resolveImageUpload(requests()[1].requestId, "img/b.png");
    resolveImageUpload(requests()[0].requestId, "img/a.png");
    await flush();

    expect(outline()?.slice(0, 4)).toEqual([
      "paragraph:one",
      "image-block:img/a.png",
      "image-block:img/b.png",
      "paragraph:two",
    ]);
  });

  it("応答を待つ間に前の本文が編集されても、位置がずれない", async () => {
    editor.setMarkdown("one\n\ntwo\n");
    drop("two", ["file:///w/a.png"]);
    editor.withView((view) => view.dispatch(view.state.tr.insertText("追記 ", 1)));
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()?.slice(0, 3)).toEqual(["paragraph:追記 one", "image-block:a.png", "paragraph:two"]);
  });

  it("空行に落としたら、その行と置き換える", async () => {
    editor.setMarkdown("one\n\n<br />\n\ntwo\n");
    expect(outline()?.slice(0, 3)).toEqual(["paragraph:one", "paragraph:", "paragraph:two"]);
    drop("", ["file:///w/a.png"]);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()?.slice(0, 3)).toEqual(["paragraph:one", "image-block:a.png", "paragraph:two"]);
  });

  it("表のセルでは、文中の画像としてセルの中に入れる", async () => {
    editor.setMarkdown("| a | b |\n| - | - |\n| 1 | 2 |\n");
    // 表のノードビューはイベントを ProseMirror に渡さないので、セルの上に落とす
    expect(drop("2", ["file:///w/a.png"], "td p")).toBe(true);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()).toContain("image:a.png");
    expect(outline()?.some((item) => item.startsWith("image-block"))).toBe(false);
  });

  it("本文の外（下の余白）に落としたら、末尾に入れる", async () => {
    editor.setMarkdown("one\n");
    expect(drop(null, ["file:///w/a.png"])).toBe(true);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()?.slice(0, 2)).toEqual(["paragraph:one", "image-block:a.png"]);
  });

  it("入れた画像（複数なら最後）を選択し、見える所までスクロールする", async () => {
    editor.setMarkdown("one\n\ntwo\n\nthree\n");
    scrollIntoView.mockClear();
    drop("three", ["file:///w/a.png", "file:///w/b.png"]);
    for (const { requestId, uri } of requests()) resolveImageUpload(requestId, uri.slice(-5));
    await flush();

    const selected = editor.withView(({ state }) => (state.selection as NodeSelection).node?.attrs.src);
    expect(selected).toBe("b.png");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("フロントマターに落としたら、その直後に入れる", async () => {
    editor.setMarkdown("---\ntitle: x\n---\n\none\n");
    expect(drop("title: x", ["file:///w/a.png"])).toBe(true);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()?.slice(0, 3)).toEqual(["frontmatter:title: x", "image-block:a.png", "paragraph:one"]);
  });

  it("表のセルの余白（段落の外）に落としても、セルの中に入れる", async () => {
    editor.setMarkdown("| a | b |\n| - | - |\n| 1 | 2 |\n");
    drop("2", ["file:///w/a.png"], "td", -1);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()).toContain("image:a.png");
  });

  it("リストの項目の間に落としたら、リストの外に出さず上の項目に入れる", async () => {
    editor.setMarkdown("- one\n- two\n- three\n");
    // 「two」の段落の先頭から 2 つ前が、項目の間
    drop("two", ["file:///w/a.png"], undefined, -2);
    resolveImageUpload(requests()[0].requestId, "a.png");
    await flush();

    expect(outline()?.slice(0, 4)).toEqual(["paragraph:one", "image-block:a.png", "paragraph:two", "paragraph:three"]);
    expect(editor.withView((view) => view.state.doc.firstChild?.childCount)).toBe(3);
  });

  it("読み取り専用のときは何もしない", () => {
    editor.setMarkdown("one\n");
    editor.setReadonly(true);
    drop("one", ["file:///w/a.png"]);
    expect(requests()).toEqual([]);
  });

  it("失敗した画像は飛ばす", async () => {
    editor.setMarkdown("one\n");
    drop("one", ["file:///w/a.png", "file:///w/b.png"]);
    rejectImageUpload(requests()[0].requestId, "not found");
    resolveImageUpload(requests()[1].requestId, "b.png");
    await flush();

    expect(outline()?.filter((item) => item.startsWith("image"))).toEqual(["image-block:b.png"]);
  });

  it("画像でないファイルには手を出さない", () => {
    editor.setMarkdown("one\n");
    drop("one", ["file:///w/notes.md"]);
    expect(requests()).toEqual([]);
  });
});
