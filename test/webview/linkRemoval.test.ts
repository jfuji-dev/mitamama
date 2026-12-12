// @vitest-environment jsdom
import { defaultValueCtx, Editor, editorViewCtx, rootCtx } from "@milkdown/kit/core";
import { configureLinkTooltip, linkTooltipAPI, linkTooltipConfig, linkTooltipPlugin } from "@milkdown/kit/component/link-tooltip";
import { commonmark, linkSchema } from "@milkdown/kit/preset/commonmark";
import { getMarkdown } from "@milkdown/kit/utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureLinkRemoval, emptyLinkRemovalPlugin } from "../../src/webview/features/linkRemoval";

const MIXED = "see [mixed **bold** text](https://example.com/b) end";
let editor: Editor;

/** 元の API（Crepe のツールチップ側）は呼ばれた範囲を記録し、解除だけ実際に行う。 */
async function setup(markdown: string) {
  const addLink = vi.fn();
  const editLink = vi.fn();
  editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, document.body.appendChild(document.createElement("div")));
      ctx.set(defaultValueCtx, markdown);
    })
    .config(configureLinkTooltip)
    .config((ctx) => ctx.update(linkTooltipAPI.key, (api) => ({ ...api, addLink, editLink })))
    .config(configureLinkRemoval)
    .use(commonmark)
    .use(linkTooltipPlugin)
    .use(emptyLinkRemovalPlugin)
    .create();
  return { addLink, editLink, api: editor.ctx.get(linkTooltipAPI.key), view: editor.ctx.get(editorViewCtx) };
}

const markdown = () => editor.action(getMarkdown()).trim();

afterEach(async () => {
  await editor.destroy();
  document.body.replaceChildren();
});

describe("リンクの解除", () => {
  it("一部だけを選んでいても、途中に太字があっても、リンク全体を解除する", async () => {
    const { api } = await setup(MIXED);
    api.removeLink(6, 8); // "mixed" の途中
    expect(markdown()).toBe("see mixed **bold** text end");
  });

  it("隣の別のリンクは残す", async () => {
    const { api } = await setup("[one](https://example.com/1)[two](https://example.com/2)");
    api.removeLink(1, 4);
    expect(markdown()).toBe("one[two](https://example.com/2)");
  });

  it("選択範囲にかかるリンクは、段落をまたいでもすべて解除する", async () => {
    const { api } = await setup("[one](https://example.com/1) a\n\nb [two](https://example.com/2)");
    api.removeLink(2, 11);
    expect(markdown()).toBe("one a\n\nb two");
  });

  it("解除した直後（ダブルクリックの 2 回目）は、URL の入力欄を開かない", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { api, addLink } = await setup(MIXED);
    api.removeLink(5, 10);
    api.addLink(5, 10);
    expect(addLink).not.toHaveBeenCalled();
    now.mockReturnValue(2000);
    api.addLink(5, 10);
    expect(addLink).toHaveBeenCalledOnce();
    now.mockRestore();
  });

  it("URL を空にして確定すると解除する", async () => {
    const { view } = await setup("plain text");
    const type = linkSchema.type(editor.ctx);
    view.dispatch(view.state.tr.addMark(1, 6, type.create({ href: "" })));
    expect(markdown()).toBe("plain text");
  });

  it("ファイルに元からある空のリンクは変えない", async () => {
    await setup("[text]() a");
    expect(markdown()).toBe("[text]() a");
  });
});

it("編集はリンク全体を対象にする", async () => {
  const { api, editLink, view } = await setup(MIXED);
  const mark = view.state.doc.nodeAt(6)!.marks[0];
  api.editLink(mark, 5, 11);
  expect(editLink).toHaveBeenCalledWith(mark, 5, 20);
});

it("説明の文言を付ける", async () => {
  await setup("a");
  expect(editor.ctx.get(linkTooltipConfig.key).inputPlaceholder).toBe("Paste link (empty to remove)");
});
