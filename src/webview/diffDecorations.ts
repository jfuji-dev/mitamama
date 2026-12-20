import { computeDocDiff } from "@milkdown/kit/plugin/diff";
import { DOMSerializer, Fragment, type Node } from "@milkdown/kit/prose/model";
import { Decoration } from "@milkdown/kit/prose/view";

/**
 * 差分表示（元の版 → 現在の版）の ProseMirror デコレーションを組み立てる。
 *
 * VSCode 標準の差分エディタ（インライン表示）に倣い、1 画面の中で
 *  - 追加・変更されたブロックは緑の背景
 *  - 削除されたブロックは元の版を赤い背景のウィジェットとして差し込む
 *  - 段落内だけで完結する変更は文字単位で、追加を緑・削除を赤の取り消し線で示す
 * とする。差分の計算自体は Milkdown の computeDocDiff（ブロック単位の LCS +
 * prosemirror-changeset）に任せ、ここでは描画の仕方だけを決める。
 *
 * DOM に触るのはウィジェットが実際に描画されるときだけなので、この関数自体は
 * DOM なしでも呼べる。
 */

export const DIFF_CLASS = {
  /** 追加・変更されたブロック（緑の背景と左端のバー） */
  insertedBlock: "wysiwyg-diff-inserted-block",
  /** 段落内の文字単位の変更を含むブロック（左端のバーのみ） */
  modifiedBlock: "wysiwyg-diff-modified-block",
  /** 追加された文字 */
  insertedText: "wysiwyg-diff-inserted-text",
  /** 削除された文字（ウィジェット） */
  removedText: "wysiwyg-diff-removed-text",
  /** 削除されたブロック（ウィジェット） */
  removedBlock: "wysiwyg-diff-removed-block",
  /** 削除された表の行（removedBlock と合わせて付ける） */
  removedRow: "wysiwyg-diff-removed-row",
} as const;

/** 変更箇所（ハンク）の通し番号を載せる属性。前後の変更への移動と概要ルーラーが使う。 */
export const DIFF_HUNK_ATTR = "data-diff-hunk";

/**
 * 差分の比較から外す属性。どちらも表示には効かないのに、元の版（パーサの出力）と
 * エディタ上の版（プラグインが後から書き換える）で値が食い違う。
 *  - heading.id … 見出しテキストから自動採番される
 *  - list_item.label … 番号付きリストの番号をプラグインが振り直す
 */
const IGNORE_ATTRS = {
  heading: ["id"],
  list_item: ["label"],
};

export interface DiffDecorations {
  decorations: Decoration[];
  /** 変更箇所（ハンク）の数。 */
  hunkCount: number;
}

interface Block {
  node: Node;
  pos: number;
}

interface Change {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/**
 * @param base 元の版（差分の左側）
 * @param doc 現在エディタに表示している版（差分の右側）
 */
export function buildDiffDecorations(base: Node, doc: Node): DiffDecorations {
  const changes = showMovedRows(base, doc, computeDocDiff(base, doc, { ignoreAttrs: IGNORE_ATTRS }));
  const builder = new DecorationBuilder(base, doc);
  for (const change of changes) {
    builder.add(change);
  }
  return builder.result();
}

/**
 * 行を並べ替えた表の差分を、行ごとの削除と追加に置き換える。
 * computeDocDiff は一致しなかった行どうしを位置の順に組にして中を比べるので、そのままだと
 * 並べ替えが「別の行への書き換え」として文字単位で示されてしまう。
 */
function showMovedRows(base: Node, doc: Node, changes: readonly Change[]): Change[] {
  let result = [...changes];
  const done = new Set<number>();
  for (const change of changes) {
    const oldTable = enclosingTable(base, change.fromA);
    const newTable = enclosingTable(doc, change.fromB);
    if (!oldTable || !newTable || done.has(newTable.pos)) {
      continue;
    }
    done.add(newTable.pos);
    const rowChanges = movedRowChanges(oldTable, newTable);
    if (!rowChanges) {
      continue;
    }
    const end = newTable.pos + newTable.node.nodeSize;
    const inTable = (c: Change) => newTable.pos < c.fromB && c.fromB < end;
    const index = result.findIndex(inTable);
    result = result.filter((c) => !inTable(c));
    result.splice(index, 0, ...rowChanges);
  }
  return result;
}

/** 行が移動していれば、行単位の変更の一覧を返す。移動が無ければ undefined。 */
function movedRowChanges(oldTable: Block, newTable: Block): Change[] | undefined {
  const oldRows = childBlocks(oldTable);
  const newRows = childBlocks(newTable);
  // common[i][j]: oldRows[i..] と newRows[j..] で、順序を保ったまま一致させられる行の数（LCS）。
  const common = Array.from({ length: oldRows.length + 1 }, () => new Array<number>(newRows.length + 1).fill(0));
  for (let i = oldRows.length - 1; i >= 0; i--) {
    for (let j = newRows.length - 1; j >= 0; j--) {
      common[i][j] = oldRows[i].node.eq(newRows[j].node)
        ? common[i + 1][j + 1] + 1
        : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }

  const changes: Change[] = [];
  const removed: Node[] = [];
  const added: Node[] = [];
  const endOf = (table: Block) => table.pos + table.node.nodeSize - 1;
  let i = 0;
  let j = 0;
  while (i < oldRows.length || j < newRows.length) {
    const oldRow = oldRows[i];
    const newRow = newRows[j];
    if (oldRow && newRow && oldRow.node.eq(newRow.node)) {
      i++;
      j++;
    } else if (oldRow && (!newRow || common[i + 1][j] >= common[i][j + 1])) {
      const at = newRow?.pos ?? endOf(newTable);
      changes.push({ fromA: oldRow.pos, toA: oldRow.pos + oldRow.node.nodeSize, fromB: at, toB: at });
      removed.push(oldRow.node);
      i++;
    } else {
      const at = oldRow?.pos ?? endOf(oldTable);
      changes.push({ fromA: at, toA: at, fromB: newRow.pos, toB: newRow.pos + newRow.node.nodeSize });
      added.push(newRow.node);
      j++;
    }
  }
  const moved = removed.some((row) => added.some((other) => row.eq(other)));
  return moved ? changes : undefined;
}

class DecorationBuilder {
  private readonly decorations: Decoration[] = [];
  /** ブロックに付けるクラス（位置 → ノードとクラス名）。同じブロックに二重に付けない。 */
  private readonly blocks = new Map<number, { node: Node; className: string; hunk: number }>();
  private hunkCount = 0;
  /** 削除ウィジェットに描いた元の版のブロックの位置。同じブロックを二重に描かない。 */
  private readonly renderedOld = new Set<number>();
  /** 直前の変更が属したトップレベルブロックの番号。近接した変更を 1 ハンクにまとめるのに使う。 */
  private lastTopIndex: number | undefined;

  constructor(
    private readonly base: Node,
    private readonly doc: Node,
  ) {}

  add(change: Change): void {
    if (this.isInlineChange(change)) {
      this.addInline(change);
    } else {
      this.addBlock(change);
    }
  }

  result(): DiffDecorations {
    const blocks = [...this.blocks].map(([pos, { node, className, hunk }]) =>
      Decoration.node(pos, pos + node.nodeSize, { class: className, [DIFF_HUNK_ATTR]: String(hunk) }),
    );
    return { decorations: [...this.decorations, ...blocks], hunkCount: this.hunkCount };
  }

  /** 変更前後がどちらも同じ 1 つの段落（や見出し）の中に収まっているか。 */
  private isInlineChange({ fromA, toA, fromB, toB }: Change): boolean {
    if (fromA < toA) {
      const $from = this.base.resolve(fromA);
      if (!isRichTextblock($from.parent) || !$from.sameParent(this.base.resolve(toA))) {
        return false;
      }
    }
    const $from = this.doc.resolve(fromB);
    return isRichTextblock($from.parent) && $from.sameParent(this.doc.resolve(toB));
  }

  private addInline(change: Change): void {
    const { fromA, toA, fromB, toB } = change;
    const hunk = this.hunkAt(fromB);
    const attrs = { [DIFF_HUNK_ATTR]: String(hunk) };

    if (fromA < toA) {
      const removed = this.base.slice(fromA, toA).content;
      this.decorations.push(
        Decoration.widget(
          fromB,
          () => {
            const span = document.createElement("span");
            span.className = DIFF_CLASS.removedText;
            span.setAttribute(DIFF_HUNK_ATTR, String(hunk));
            span.appendChild(serializerFor(this.base).serializeFragment(removed));
            return span;
          },
          // side: -1 で削除（赤）をキャレットの手前、追加（緑）をその後ろに並べる。
          { side: -1, key: widgetKey("removed-text", removed), ignoreSelection: true },
        ),
      );
    }
    if (fromB < toB) {
      this.decorations.push(Decoration.inline(fromB, toB, { class: DIFF_CLASS.insertedText, ...attrs }));
    }

    const $from = this.doc.resolve(fromB);
    this.decorateBlock($from.before(), $from.parent, DIFF_CLASS.modifiedBlock, hunk);
  }

  private addBlock(change: Change): void {
    const { fromA, toA, fromB, toB } = change;
    // 元の版は削除ウィジェットとして描き直すので、表は行だけ取り出さず丸ごと描く。
    // 現在の版は行（<tr>）にそのままクラスを付けられるので、中へ降りて行単位で示す。
    // ただし丸ごとの行の削除・置き換えは、現在の表の中に行として差し込む。
    const oldRows = fromA < toA ? collectBlocks(this.base, fromA, toA, { keepTables: false }) : [];
    const asRows = oldRows.length > 0 && oldRows.every((block) => isRow(block.node)) && isInTable(this.doc, fromB);
    const oldBlocks = asRows ? oldRows : fromA < toA ? collectBlocks(this.base, fromA, toA, { keepTables: true }) : [];
    const newBlocks = fromB < toB ? collectBlocks(this.doc, fromB, toB, { keepTables: false }) : [];
    const visibleOld = oldBlocks.filter((block) => !isEmptyTextblock(block.node));
    const visibleNew = newBlocks.filter((block) => !isEmptyTextblock(block.node));
    // 空段落の出入りだけ（Crepe が末尾に空段落を補うなど）は見た目に表れないので変更として扱わない。
    if (visibleOld.length === 0 && visibleNew.length === 0) {
      return;
    }

    // 削除されたブロックは、置き換わった新しいブロックの直前（無ければ削除された位置）に差し込む。
    let anchor = newBlocks[0]?.pos ?? blockBoundary(this.doc, fromB);
    // 行でないもの（元の表など）は表の中に置けないので、表の手前に出す。
    if (!asRows) {
      anchor = outsideTable(this.doc, anchor);
    }
    const hunk = this.hunkAt(anchor);

    // コードブロックやフロントマターの中の離れた 2 箇所など、複数の変更が同じ元のブロックに
    // 当たることがある。ブロックは丸ごと描くので、最初の 1 回だけにする。
    const pendingOld = visibleOld.filter((block) => !this.renderedOld.has(block.pos));
    if (pendingOld.length > 0) {
      pendingOld.forEach((block) => this.renderedOld.add(block.pos));
      const nodes = pendingOld.map((block) => block.node);
      // ウィジェットの DOM は 1 つの要素でなければならないので、行は 1 行ずつ差し込む。
      for (const group of asRows ? nodes.map((node) => [node]) : [nodes]) {
        const render = () =>
          asRows ? this.renderRemovedRow(group[0], hunk) : this.renderRemovedBlocks(group, hunk);
        this.decorations.push(
          Decoration.widget(anchor, render, {
            side: -1,
            key: widgetKey("removed-block", Fragment.from(group)),
            ignoreSelection: true,
          }),
        );
      }
    }

    for (const { node, pos } of visibleNew) {
      this.decorateBlock(pos, node, DIFF_CLASS.insertedBlock, hunk);
      // 一部だけが変わったブロックは、変わった文字も濃い色で示す（VSCode の文字単位の強調と同じ）。
      const end = pos + node.nodeSize;
      if (isRichTextblock(node) && (pos < fromB || toB < end)) {
        const from = Math.max(fromB, pos + 1);
        const to = Math.min(toB, end - 1);
        if (from < to) {
          this.decorations.push(
            Decoration.inline(from, to, { class: DIFF_CLASS.insertedText, [DIFF_HUNK_ATTR]: String(hunk) }),
          );
        }
      }
    }
  }

  /**
   * 削除された行。表の中に置くので、行のまま表示する。要素は <tr> にしない: Crepe の表の
   * 操作メニューは表の中の <tr> を上から数えて位置を決めるので、数に入ると下の行ほどずれる。
   */
  private renderRemovedRow(node: Node, hunk: number): HTMLElement {
    const serialized = serializerFor(this.base).serializeNode(node) as HTMLElement;
    const row = document.createElement("div");
    row.className = `${DIFF_CLASS.removedBlock} ${DIFF_CLASS.removedRow}`;
    row.setAttribute(DIFF_HUNK_ATTR, String(hunk));
    row.append(...serialized.childNodes);
    return row;
  }

  private renderRemovedBlocks(nodes: Node[], hunk: number): HTMLElement {
    const container = document.createElement("div");
    container.className = DIFF_CLASS.removedBlock;
    container.setAttribute(DIFF_HUNK_ATTR, String(hunk));
    const serializer = serializerFor(this.base);
    for (const node of nodes) {
      try {
        container.appendChild(serializer.serializeNode(node));
      } catch {
        // toDOM を持たないノードなど。中身の文字だけでも見せる。
        const fallback = document.createElement("pre");
        fallback.textContent = node.textContent;
        container.appendChild(fallback);
      }
    }
    // 見出しの id などが現在の版と重複すると、ページ内リンクの飛び先が削除側になってしまう。
    for (const element of container.querySelectorAll("[id]")) {
      element.removeAttribute("id");
    }
    return container;
  }

  /**
   * ブロックにクラスを付ける。1 つのブロックには複数の変更が当たることがあるので
   * （段落内の 2 箇所が別々に変わった場合など）位置ごとに 1 つだけ覚えておき、
   * 実際のデコレーションは result() でまとめて作る。どちらのクラスも左端のバーを
   * 出すため、重ねると二重に描かれてしまう。
   */
  private decorateBlock(pos: number, node: Node, className: string, hunk: number): void {
    // 「追加」（緑背景）は「変更」（青いバーだけ）より情報が多いので優先する。
    if (this.blocks.get(pos)?.className === DIFF_CLASS.insertedBlock) {
      return;
    }
    this.blocks.set(pos, { node, className, hunk });
  }

  /**
   * pos を含むトップレベルブロックが直前の変更と同じか隣なら同じハンク、離れていれば
   * 新しいハンクの番号を返す（VSCode でも連続した行の変更は 1 つの変更として移動する）。
   */
  private hunkAt(pos: number): number {
    const topIndex = this.doc.resolve(Math.min(pos, this.doc.content.size)).index(0);
    if (this.lastTopIndex === undefined || topIndex - this.lastTopIndex > 1) {
      this.hunkCount++;
    }
    this.lastTopIndex = topIndex;
    return this.hunkCount - 1;
  }
}

/**
 * [from, to) にかかるブロックを集める。丸ごと含まれるブロックはそのまま、
 * 一部だけかかるコンテナ（リストや引用）は中へ降りて、かかっている子だけを取る。
 * 段落・コードブロックは一部だけかかっていても丸ごと取る。keepTables なら表も丸ごと取る
 * （表の行やセルだけを取り出しても表として描けないため）。
 */
export function collectBlocks(doc: Node, from: number, to: number, options: { keepTables: boolean }): Block[] {
  const blocks: Block[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isBlock) {
      return false;
    }
    const contained = from <= pos && pos + node.nodeSize <= to;
    const indivisible =
      node.isTextblock || node.isAtom || (options.keepTables && node.type.spec.tableRole === "table");
    // コンテナの開きタグだけの変更（チェックの切り替えや番号の開始値）は、そのノードの変更。
    const attrsOnly = from === pos && to === pos + 1;
    if (contained || indivisible || attrsOnly) {
      blocks.push({ node, pos });
      return false;
    }
    return true;
  });
  return blocks;
}

/** 文字単位のデコレーションが描画できるテキストブロック（コードブロックは CodeMirror が描くので除く）。 */
function isRichTextblock(node: Node): boolean {
  return node.isTextblock && !node.type.spec.code;
}

function isEmptyTextblock(node: Node): boolean {
  return node.isTextblock && node.content.size === 0;
}

function isRow(node: Node): boolean {
  return node.type.spec.tableRole === "row";
}

function isInTable(doc: Node, pos: number): boolean {
  return doc.resolve(pos).parent.type.spec.tableRole === "table";
}

/** pos を中に含むいちばん内側の表。 */
function enclosingTable(doc: Node, pos: number): Block | undefined {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.spec.tableRole === "table") {
      return { node: $pos.node(depth), pos: $pos.before(depth) };
    }
  }
  return undefined;
}

function childBlocks({ node, pos }: Block): Block[] {
  const blocks: Block[] = [];
  node.forEach((child, offset) => blocks.push({ node: child, pos: pos + 1 + offset }));
  return blocks;
}

/** pos が表の中なら、その表の直前に寄せる。 */
function outsideTable(doc: Node, pos: number): number {
  const $pos = doc.resolve(pos);
  for (let depth = 1; depth <= $pos.depth; depth++) {
    if ($pos.node(depth).type.spec.tableRole === "table") {
      return $pos.before(depth);
    }
  }
  return pos;
}

/** pos が段落の中なら、その段落の直前（ブロックの境目）に寄せる。 */
function blockBoundary(doc: Node, pos: number): number {
  const $pos = doc.resolve(pos);
  return $pos.parent.inlineContent ? $pos.before() : pos;
}

/**
 * 削除ウィジェットの同一性を決める鍵。
 *
 * 位置ではなく中身から作る。差分は編集が止まるたびに計算し直すので、位置を鍵にすると
 * 打つたびに鍵が変わり、ProseMirror がウィジェットの DOM を作り直してしまう。
 * キャレットのすぐ手前にある DOM が入れ替わるとカーソルの表示位置が飛ぶので、
 * 中身が変わっていない限り同じ鍵にして作り直させない。
 */
function widgetKey(prefix: string, content: Fragment): string {
  return `${prefix}-${content.textBetween(0, content.size, "\n")}`;
}

const serializers = new WeakMap<object, DOMSerializer>();

function serializerFor(node: Node): DOMSerializer {
  const schema = node.type.schema;
  let serializer = serializers.get(schema);
  if (!serializer) {
    serializer = DOMSerializer.fromSchema(schema);
    serializers.set(schema, serializer);
  }
  return serializer;
}
