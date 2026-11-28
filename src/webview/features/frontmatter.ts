import type { Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import { blockConfig } from "@milkdown/kit/plugin/block";
import { clearTextInCurrentBlockCommand } from "@milkdown/kit/preset/commonmark";
import { TextSelection } from "@milkdown/kit/prose/state";
import { $node, $nodeSchema, $remark, $useKeymap } from "@milkdown/kit/utils";
import remarkFrontmatter from "remark-frontmatter";

/**
 * Markdown のフロントマター（文書先頭の `---` / `+++` で囲まれたメタデータ）対応。
 *
 * commonmark にはフロントマターの概念がないため、素の Crepe は `---` を区切り線
 * （thematic break）、続く `title: x` を段落や setext 見出しとして解釈してしまう。
 * つまり WYSIWYG で開いて一文字でも編集すると、フロントマターが
 * `---\n\n## title: x` のような別物に書き換わって失われる。
 *
 * ここでは
 *  1. remark-frontmatter をパーサ/シリアライザに差し込んで mdast の
 *     `yaml` / `toml` ノードとして認識させ、
 *  2. それを受け取る ProseMirror ノード `frontmatter` を定義し、
 *  3. 文書の先頭にだけ置けるよう doc の content を指定する
 * ことで、フロントマターを「中身をそのまま編集できる 1 つのブロック」として
 * 往復させる。差分表示（diffDecorations.ts）もコードブロックと同じ
 * ブロック単位の比較対象として自動的に扱われる。
 */

/** フロントマターの記法。`---` が YAML、`+++` が TOML。mdast のノード型名でもある。 */
export type FrontmatterFormat = "yaml" | "toml";

const FORMATS: readonly FrontmatterFormat[] = ["yaml", "toml"];

function isFrontmatterFormat(value: unknown): value is FrontmatterFormat {
  return FORMATS.includes(value as FrontmatterFormat);
}

/**
 * remark-frontmatter をパーサとシリアライザの両方に登録する。
 *
 * YAML (`---`) と TOML (`+++`) の両方を有効にする。どちらも「文書の先頭」
 * でのみフロントマターとして解釈されるので、本文中の `---`（区切り線）や
 * `+++` の扱いは変わらない。
 */
export const remarkFrontmatterPlugin = $remark("remarkFrontmatter", () => remarkFrontmatter, [
  ...FORMATS,
]);

/**
 * フロントマターのノード。中身は整形せず生のテキストとして持つ
 * （コードブロックと同じ `code: true` の textblock）。
 *
 * - `group` を持たない: `block` の仲間にすると段落やリストと同じ場所に
 *   挿入・ドラッグできてしまい、文書の途中に `---` が書き出されて
 *   次回パース時に区切り線へ化けてしまう。置ける場所は下の
 *   docSchemaWithFrontmatter で先頭 1 つだけに限定する。
 * - `isolating: true`: 本文と結合・分割されないようにする。
 */
export const frontmatterSchema = $nodeSchema("frontmatter", () => ({
  content: "text*",
  marks: "",
  defining: true,
  code: true,
  isolating: true,
  attrs: {
    format: {
      default: "yaml" satisfies FrontmatterFormat,
      validate: "string",
    },
  },
  parseDOM: [
    {
      tag: 'div[data-type="frontmatter"]',
      preserveWhitespace: "full" as const,
      getAttrs: (dom: HTMLElement | string) => {
        if (typeof dom === "string") {
          return { format: "yaml" };
        }
        const format = dom.dataset.format;
        return { format: isFrontmatterFormat(format) ? format : "yaml" };
      },
    },
  ],
  toDOM: (node: ProseNode) => [
    "div",
    {
      "data-type": "frontmatter",
      "data-format": String(node.attrs.format),
      class: "frontmatter",
    },
    ["pre", ["code", { spellcheck: "false" }, 0]],
  ],
  parseMarkdown: {
    match: ({ type }) => isFrontmatterFormat(type),
    runner: (state, node, type) => {
      state.openNode(type, { format: node.type });
      const value = node.value as string | null;
      if (value) {
        state.addText(value);
      }
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "frontmatter",
    runner: (state, node) => {
      const format = isFrontmatterFormat(node.attrs.format) ? node.attrs.format : "yaml";
      state.addNode(format, undefined, node.textContent);
    },
  },
}));

/**
 * doc の content を `frontmatter? (block | page_break)+` にした版。
 *
 * preset-commonmark の docSchema（`block+`）を同じ id で上書きする
 * （editor.ts の .use() 順序に依存。imageBlockSchemaWithAlt と同じ要領）。
 * これによりフロントマターは「文書の先頭に最大 1 つ」に制限され、
 * ドラッグや貼り付けで本文の途中へ紛れ込むことがなくなる。
 * 改ページ（pageBreak.ts）も、文書の直下にだけ置けるようここに挙げる。
 * runner は docSchema と同じ（内容式だけを差し替えたいだけなので）。
 */
export const docSchemaWithFrontmatter = $node("doc", () => ({
  content: "frontmatter? (block | page_break)+",
  parseMarkdown: {
    match: ({ type }) => type === "root",
    runner: (state, node, type) => {
      state.injectRoot(node, type);
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "doc",
    runner: (state, node) => {
      state.openNode("root");
      // 末尾の空段落は書き出さない。表などで終わる文書には trailing プラグインが
      // 編集用の空段落を足すが、そのまま書き出すと空行を表す `<br />` が残る。
      // Milkdown 7.23 からこの除外は標準の doc ノード側で行うようになったため、
      // doc を差し替えているここでも同じことをする。
      const last = node.lastChild;
      const content =
        last?.type.name === "paragraph" && last.content.size === 0
          ? node.content.cut(0, node.content.size - last.nodeSize)
          : node.content;
      state.next(content);
    },
  },
}));

/**
 * フロントマターのキーマップ。
 *
 * 中身が空になったフロントマターで Backspace を押したらブロックごと消す。
 * `isolating` なノードは前の（この場合は存在しない）ブロックと結合できないため、
 * これが無いと「空の `---\n---` だけが残って消せない」状態になる。
 */
export const frontmatterKeymap = $useKeymap("frontmatterKeymap", {
  RemoveEmptyFrontmatter: {
    shortcuts: "Backspace",
    command: (ctx) => () => {
      const view = ctx.get(editorViewCtx);
      const { state } = view;
      const { $from, empty } = state.selection;
      if (!empty || $from.parent.type !== frontmatterSchema.type(ctx)) {
        return false;
      }
      if ($from.parent.content.size > 0) {
        // 中身が残っているときは通常の Backspace（文字削除）に任せる。
        return false;
      }
      view.dispatch(state.tr.delete($from.before(), $from.after()).scrollIntoView());
      return true;
    },
  },
});

/**
 * フロントマターのブロックにはドラッグハンドル（左に出る "⠿" と "+"）を出さない。
 *
 * 置ける場所は先頭だけなので、ドラッグで本文の途中へ落とされると
 * ProseMirror の整形で段落に変換され、`---` の囲みが失われる。
 * plugin-block の filterNodes で対象外にして、そもそも掴めないようにする。
 */
export function configureFrontmatterBlockFilter(ctx: Ctx): void {
  const previous = ctx.get(blockConfig.key).filterNodes;
  ctx.set(blockConfig.key, {
    filterNodes: (pos, node) => {
      if (node.type.name === "frontmatter") {
        return false;
      }
      return previous(pos, node);
    },
  });
}

/**
 * スラッシュメニューの Advanced グループから、文書の先頭にフロントマターを
 * 挿入する。すでにある場合はその中へカーソルを移すだけ。
 *
 * 呼び出しに使った `/` が残っている段落は、Crepe 標準のメニュー項目と同じく
 * clearTextInCurrentBlockCommand で空にする（menu/config.ts の各 onRun と同じ流儀）。
 */
export function insertFrontmatter(ctx: Ctx): void {
  const view = ctx.get(editorViewCtx);
  const type = frontmatterSchema.type(ctx);

  if (view.state.doc.firstChild?.type !== type) {
    ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
    const tr = view.state.tr.insert(0, type.create());
    view.dispatch(tr);
  }

  // フロントマターの中身（先頭）にカーソルを置く。
  const { state } = view;
  view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(1))).scrollIntoView());
  view.focus();
}
