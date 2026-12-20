// @vitest-environment jsdom
import { Editor, parserCtx, rootCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { Node } from "@milkdown/kit/prose/model";
import type { Decoration } from "@milkdown/kit/prose/view";
import { beforeAll, describe, expect, it } from "vitest";
import { buildDiffDecorations, DIFF_CLASS, DIFF_HUNK_ATTR } from "../../src/webview/diffDecorations";

let parse: (markdown: string) => Node;

beforeAll(async () => {
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, document.createElement("div"));
    })
    .use(commonmark)
    .use(gfm);
  await editor.create();
  parse = editor.action((ctx) => ctx.get(parserCtx)) as (markdown: string) => Node;
});

/** デコレーションを「種類: 対象テキスト」の一覧にして比べやすくする。 */
function describeDecorations(doc: Node, decorations: Decoration[]): string[] {
  return decorations.map((decoration) => {
    const spec = decoration as unknown as {
      type: { attrs?: Record<string, string>; toDOM?: unknown; spec?: unknown };
    };
    if (typeof spec.type.toDOM === "function") {
      const dom = (spec.type.toDOM as () => HTMLElement)();
      return `widget.${dom.className}: ${dom.textContent}`;
    }
    const className = spec.type.attrs?.class;
    return `${className}: ${doc.textBetween(decoration.from, decoration.to, "|")}`;
  });
}

/** 削除ウィジェットの同一性を決める鍵（ProseMirror が DOM を使い回す判断に使う）。 */
function widgetKeyOf(decorations: Decoration[]): string | undefined {
  const widget = decorations.find(
    (decoration) => typeof (decoration as unknown as { type: { toDOM?: unknown } }).type.toDOM === "function",
  );
  return (widget as unknown as { type: { spec: { key?: string } } } | undefined)?.type.spec.key;
}

function diff(before: string, after: string) {
  const base = parse(before);
  const doc = parse(after);
  const { decorations, hunkCount } = buildDiffDecorations(base, doc);
  return { hunkCount, items: describeDecorations(doc, decorations), decorations };
}

describe("buildDiffDecorations", () => {
  it("同じ内容なら何も付けない", () => {
    expect(diff("# 見出し\n\n本文\n", "# 見出し\n\n本文\n")).toMatchObject({ hunkCount: 0, items: [] });
  });

  it("段落内の変更は文字単位で追加（緑）と削除（取り消し線）を示す", () => {
    const { items, hunkCount } = diff("今日は晴れです。\n", "今日は雨です。\n");
    expect(hunkCount).toBe(1);
    expect(items).toContain(`widget.${DIFF_CLASS.removedText}: 晴れ`);
    expect(items).toContain(`${DIFF_CLASS.insertedText}: 雨`);
    expect(items).toContain(`${DIFF_CLASS.modifiedBlock}: 今日は雨です。`);
  });

  it("同じ段落に 2 箇所の変更が当たってもブロックのクラスは 1 つだけ付ける", () => {
    const { items } = diff("今日は晴れで明日は雨です。\n", "今日は雨で明日は晴れです。\n");
    expect(items.filter((item) => item.startsWith(`${DIFF_CLASS.modifiedBlock}:`))).toHaveLength(1);
    expect(items.filter((item) => item.startsWith(`${DIFF_CLASS.insertedText}:`)).length).toBeGreaterThan(1);
  });

  it("追加された段落はブロックごと緑にする", () => {
    const { items, hunkCount } = diff("一段落目\n\n三段落目\n", "一段落目\n\n二段落目\n\n三段落目\n");
    expect(hunkCount).toBe(1);
    expect(items).toEqual([`${DIFF_CLASS.insertedBlock}: 二段落目`]);
  });

  it("削除された段落は元の内容をウィジェットとして差し込む", () => {
    const { items, hunkCount } = diff("一段落目\n\n二段落目\n\n三段落目\n", "一段落目\n\n三段落目\n");
    expect(hunkCount).toBe(1);
    expect(items).toEqual([`widget.${DIFF_CLASS.removedBlock}: 二段落目`]);
  });

  it("削除した表の行は tr にしない（表の操作メニューが tr を数えて位置を決めるため）", () => {
    const { decorations } = diff("| a |\n| - |\n| 1 |\n| 2 |\n", "| a |\n| - |\n| 2 |\n");
    const rows = decorations
      .map((decoration) => (decoration as unknown as { type: { toDOM?: () => HTMLElement } }).type.toDOM?.())
      .filter((element) => element !== undefined);
    expect(rows).toHaveLength(1);
    expect(rows[0].matches(`div.${DIFF_CLASS.removedRow}`)).toBe(true);
    expect(rows[0].querySelector("tr")).toBeNull();
    expect(rows[0].textContent).toBe("1");
  });

  it("表の行の並べ替えは、文字の書き換えではなく行の削除と追加で示す", () => {
    const table = (rows: string[]) => `| 名前 | 色 |\n| - | - |\n${rows.map((row) => `| ${row} | ${row}色 |\n`).join("")}`;
    const { items } = diff(table(["a", "b", "c", "d", "e"]), table(["b", "a", "d", "c", "e"]));
    expect(items.filter((item) => item.startsWith(`widget.${DIFF_CLASS.removedText}`))).toEqual([]);
    expect(items.filter((item) => item.startsWith(`widget.${DIFF_CLASS.removedBlock}`))).toHaveLength(2);
    expect(items.filter((item) => item.startsWith(`${DIFF_CLASS.insertedBlock}`))).toHaveLength(2);
  });

  it("見出しの自動採番 id の違いは差分にしない", () => {
    const base = parse("# 見出し\n");
    const doc = parse("# 見出し\n");
    const heading = doc.firstChild!;
    const withId = doc.copy(doc.content.replaceChild(0, heading.type.create({ ...heading.attrs, id: "midashi" }, heading.content)));
    expect(buildDiffDecorations(base, withId).hunkCount).toBe(0);
  });

  it("リスト項目の変更は該当項目だけを示す", () => {
    const { items } = diff("- りんご\n- みかん\n- ぶどう\n", "- りんご\n- みかん\n- ぶどう\n- もも\n");
    expect(items).toEqual([`${DIFF_CLASS.insertedBlock}: もも`]);
  });

  it("コードブロックの変更は旧版を削除ブロック、新版を追加ブロックとして示す", () => {
    const { items } = diff("```js\nconst a = 1;\n```\n", "```js\nconst a = 2;\n```\n");
    expect(items).toContain(`widget.${DIFF_CLASS.removedBlock}: const a = 1;`);
    expect(items).toContain(`${DIFF_CLASS.insertedBlock}: const a = 2;`);
  });

  it("1 つのコードブロック内の離れた 2 行を変えても、削除ブロックは 1 回だけ描く", () => {
    const { items } = diff("```js\na = 1;\nkeep();\nb = 2;\n```\n", "```js\na = 9;\nkeep();\nb = 8;\n```\n");
    expect(items.filter((item) => item.startsWith(`widget.${DIFF_CLASS.removedBlock}:`))).toEqual([
      `widget.${DIFF_CLASS.removedBlock}: a = 1;\nkeep();\nb = 2;`,
    ]);
  });

  it("表から削除した行は、元の表ではなく行だけを削除した位置に差し込む", () => {
    const { items } = diff("| a |\n| - |\n| 1 |\n| 2 |\n| 3 |\n| 4 |\n", "| a |\n| - |\n| 2 |\n| 4 |\n");
    const row = `widget.${DIFF_CLASS.removedBlock} ${DIFF_CLASS.removedRow}`;
    expect(items).toEqual([`${row}: 1`, `${row}: 3`]);
  });

  it("表の列の配置だけの変更では、元の表を表の手前に差し込む", () => {
    const base = parse("| a |\n| :- |\n| 1 |\n");
    const doc = parse("| a |\n| -: |\n| 1 |\n");
    const widgets = buildDiffDecorations(base, doc).decorations.filter(
      (d) => typeof (d as unknown as { type: { toDOM?: unknown } }).type.toDOM === "function",
    );
    expect(widgets.map((d) => d.from)).toEqual([0]);
  });

  it("タスクのチェックだけの切り替えを変更として示す", () => {
    const { items } = diff("- [ ] a\n- [ ] b\n", "- [x] a\n- [ ] b\n");
    expect(items).toContain(`widget.${DIFF_CLASS.removedBlock}: a`);
    expect(items).toContain(`${DIFF_CLASS.insertedBlock}: a`);
    expect(items).toHaveLength(2);
  });

  it("番号付きリストの開始番号だけの変更を示す", () => {
    const { items } = diff("1. a\n2. b\n", "5. a\n6. b\n");
    expect(items).toContain(`${DIFF_CLASS.insertedBlock}: a|b`);
  });

  it("離れた変更は別のハンクとして番号を振る", () => {
    const { hunkCount, decorations } = diff("A\n\nB\n\nC\n", "A2\n\nB\n\nC2\n");
    expect(hunkCount).toBe(2);
    const hunks = new Set(
      decorations.map((d) => (d as unknown as { type: { attrs?: Record<string, string> } }).type.attrs?.[DIFF_HUNK_ATTR]),
    );
    expect(hunks).toEqual(new Set(["0", "1"]));
  });

  it("隣り合うブロックの変更は 1 ハンクにまとめる", () => {
    expect(diff("abcdef\n", "abc\n\ndef\n").hunkCount).toBe(1);
    expect(diff("A\n\nB\n\nC\n\nD\n", "A2\n\nB2\n\nC2\n\nD\n").hunkCount).toBe(1);
  });

  it("表に追加された行は行単位で示す", () => {
    const { items } = diff("| a | b |\n| - | - |\n| 1 | 2 |\n", "| a | b |\n| - | - |\n| 1 | 2 |\n| 5 | 6 |\n");
    expect(items).toEqual([`${DIFF_CLASS.insertedBlock}: 5|6`]);
  });

  it("削除ウィジェットの鍵は位置ではなく中身から作る（編集ごとに DOM を作り直さないため）", () => {
    // 同じ「文」の削除を、base の中の違う位置で起こす。
    const near = diff("本文です\n", "本です\n");
    const far = diff("前置き\n\n本文です\n", "前置き\n\n本です\n");
    expect(widgetKeyOf(near.decorations)).toBe(widgetKeyOf(far.decorations));
  });

  it("削除側の見出しから id を外す（ページ内リンクの飛び先が重複しないように）", () => {
    const { decorations } = diff("# 見出し\n", "## 見出し\n");
    const widget = decorations.find((d) => typeof (d as unknown as { type: { toDOM?: unknown } }).type.toDOM === "function");
    const dom = (widget as unknown as { type: { toDOM: () => HTMLElement } }).type.toDOM();
    expect(dom.querySelector("h1")).not.toBeNull();
    expect(dom.querySelector("[id]")).toBeNull();
  });

  it("末尾の空段落の出入りは変更として数えない", () => {
    const base = parse("本文\n");
    const doc = base.copy(base.content.addToEnd(base.type.schema.nodes.paragraph.create()));
    expect(buildDiffDecorations(base, doc).hunkCount).toBe(0);
  });
});
