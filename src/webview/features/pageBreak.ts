import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import { clearTextInCurrentBlockCommand } from "@milkdown/kit/preset/commonmark";
import { Selection } from "@milkdown/kit/prose/state";
import { $nodeSchema, $remark } from "@milkdown/kit/utils";
import { t } from "../l10n";

/**
 * 改ページ。Markdown では、単独で置いた次の形の HTML を改ページとして扱う。
 *
 *   <div style="break-before: page;"></div>
 *   <div style="page-break-after: always;"></div>
 *
 * 他の HTML はこれまでどおり文字のまま見せる（HTML を解釈して描画することはしない）。
 * 認識した場合も書かれた文字列をそのまま保存する。置けるのは文書の直下だけで、
 * 表・リスト・引用の中のものは改ページにしない。
 */

const MDAST_TYPE = "pageBreak";
const DEFAULT_VALUE = '<div style="break-before: page;"></div>';
/** 中身が空で、属性が style だけの div。 */
const EMPTY_DIV = /^<div\s+style\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')\s*>\s*<\/div>$/i;
const BREAK_DECLARATION = /^(?:break-before\s*:\s*page|page-break-after\s*:\s*always)$/i;

export function isPageBreakHtml(html: string): boolean {
  const match = EMPTY_DIV.exec(html.trim());
  const style = match?.[1] ?? match?.[2];
  return style !== undefined && style.split(";").some((declaration) => BREAK_DECLARATION.test(declaration.trim()));
}

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

/**
 * 文書の直下にある改ページの HTML を専用のノードにする。ブロックの HTML は
 * Milkdown が段落で包むので、それだけが中身の段落も対象にする。
 */
function replacePageBreaks(root: MdastNode): void {
  root.children = root.children?.map((child) => {
    const html = child.type === "paragraph" && child.children?.length === 1 ? child.children[0] : child;
    return html.type === "html" && isPageBreakHtml(html.value ?? "")
      ? { type: MDAST_TYPE, value: html.value }
      : child;
  });
}

export const remarkPageBreakPlugin = $remark("remarkPageBreak", () => () => (tree) => {
  replacePageBreaks(tree as MdastNode);
});

/**
 * 改ページのノード。`group` を持たせず、doc の content に直接挙げることで
 * 文書の直下にだけ置けるようにする（frontmatter.ts の docSchemaWithFrontmatter）。
 * リストなどの中に入ると、保存して開き直したときに改ページでなくなるため。
 *
 * `page-break-marker` クラスと `data-label` は編集画面の目印で、書き出しでは外す
 * （features/exportSnapshot.ts）。
 */
export const pageBreakSchema = $nodeSchema("page_break", () => ({
  atom: true,
  selectable: true,
  attrs: {
    value: { default: DEFAULT_VALUE, validate: "string" },
  },
  parseDOM: [
    {
      tag: 'div[data-type="page-break"]',
      getAttrs: (dom: HTMLElement) => ({ value: dom.dataset.value ?? DEFAULT_VALUE }),
    },
  ],
  toDOM: (node) => [
    "div",
    {
      "data-type": "page-break",
      "data-value": String(node.attrs.value),
      "data-label": t("Page break"),
      class: "page-break-marker",
    },
  ],
  parseMarkdown: {
    match: ({ type }) => type === MDAST_TYPE,
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value as string });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "page_break",
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.value as string);
    },
  },
}));

/**
 * スラッシュメニューから改ページを入れる。空の段落で呼べばその位置に、
 * 表やリストの中で呼べばそのブロックの後ろに入れ、カーソルは改ページの次へ移す。
 */
export function insertPageBreak(ctx: Ctx): void {
  ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);

  const view = ctx.get(editorViewCtx);
  const { state } = view;
  const { $from } = state.selection;
  const replacesParagraph = $from.depth === 1 && $from.parent.content.size === 0;
  const pos = replacesParagraph ? $from.before() : $from.after(1);
  const node = pageBreakSchema.type(ctx).create();
  const tr = state.tr.insert(pos, node);
  const after = pos + node.nodeSize;

  // 後ろに書ける場所が無ければ空の段落を足す。呼び出した空の段落は、
  // 後ろにテキストのブロックがあれば残さない（空行として保存されるため）。
  const rest = replacesParagraph ? after + $from.parent.nodeSize : after;
  const next = tr.doc.resolve(rest).nodeAfter;
  if (replacesParagraph) {
    if (next?.isTextblock) {
      tr.delete(after, rest);
    }
  } else if (!next?.isTextblock) {
    tr.insert(after, state.schema.nodes.paragraph.create());
  }
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(after), 1)).scrollIntoView());
  view.focus();
}
