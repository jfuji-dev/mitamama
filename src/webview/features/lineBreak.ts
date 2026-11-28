import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import { insertHardbreakCommand } from "@milkdown/kit/preset/commonmark";
import { $nodeSchema, $remark, $useKeymap } from "@milkdown/kit/utils";

/**
 * 本文中の `<br>` と、段落内の改行キー。
 *
 * Milkdown は空の段落を `<br />` として保存し、読み込み時に取り除く
 * （remark-preserve-empty-line）。その除去は本文中や表のセル内の `<br>` にも及ぶため、
 * そのままだと `a<br>b` が `ab` になって改行が失われる。ここでは除去より先に
 * 文字と並んでいる `<br>` を専用のノードに置き換えて、書かれたとおりに往復させる。
 */

const MDAST_TYPE = "htmlBreak";
const BR_TAG = /^<br\s*\/?>$/i;

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

/**
 * `<br>` だけが中身の段落やセルは、Milkdown が空行の保持に使う形なので触らない。
 */
function replaceBreakTags(node: MdastNode): void {
  const children = node.children;
  if (!children) {
    return;
  }
  for (const child of children) {
    if (children.length > 1 && child.type === "html" && BR_TAG.test(child.value?.trim() ?? "")) {
      child.type = MDAST_TYPE;
    } else {
      replaceBreakTags(child);
    }
  }
}

/** remarkPreserveEmptyLinePlugin より先に登録すること（editor.ts 参照）。 */
export const remarkHtmlBreakPlugin = $remark("remarkHtmlBreak", () => () => (tree) => {
  replaceBreakTags(tree as MdastNode);
});

/** `<br>` として保存する改行。表のセルや見出しのように 1 行で書く場所でも使える。 */
export const htmlBreakSchema = $nodeSchema("html_break", () => ({
  inline: true,
  group: "inline",
  selectable: false,
  attrs: {
    value: { default: "<br>", validate: "string" },
  },
  parseDOM: [
    {
      tag: 'br[data-type="html-break"]',
      // 素の `br`（hardbreak）より先に判定する。
      priority: 60,
      getAttrs: (dom: HTMLElement) => ({ value: dom.dataset.value ?? "<br>" }),
    },
  ],
  toDOM: (node) => ["br", { "data-type": "html-break", "data-value": String(node.attrs.value) }],
  leafText: () => "\n",
  parseMarkdown: {
    match: ({ type }) => type === MDAST_TYPE,
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value as string });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "html_break",
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.value as string);
    },
  },
}));

/**
 * カーソル位置に段落内の改行を入れる。表のセルと見出しは Markdown の改行
 * （行末の `\`）を書けないので `<br>` にする。コードブロックなどでは何もしない。
 */
function insertLineBreak(ctx: Ctx): boolean {
  const view = ctx.get(editorViewCtx);
  const { $from } = view.state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) {
    return false;
  }
  let needsHtml = $from.parent.type.name === "heading";
  for (let depth = $from.depth; depth > 0; depth--) {
    needsHtml ||= $from.node(depth).type.name === "table";
  }
  if (!needsHtml) {
    return ctx.get(commandsCtx).call(insertHardbreakCommand.key);
  }
  view.dispatch(view.state.tr.replaceSelectionWith(htmlBreakSchema.type(ctx).create()).scrollIntoView());
  return true;
}

/** Word の Shift+Enter に加え、Alt+Enter（Excel のセル内改行）でも改行できるようにする。 */
export const lineBreakKeymap = $useKeymap("lineBreakKeymap", {
  InsertLineBreak: {
    shortcuts: ["Shift-Enter", "Alt-Enter"],
    // Milkdown 標準の Shift-Enter（表の中では何もしない）より先に処理する。
    priority: 100,
    command: (ctx) => () => insertLineBreak(ctx),
  },
});
