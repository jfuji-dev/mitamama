/**
 * PDF / 印刷で、紙面の幅からはみ出すブロック数式（`$$ … $$`、#21）と表（#26）を縮めて収める。
 *
 * ブロック数式は KaTeX が文字を並べた HTML で折り返さず、Crepe はプレビューを
 * `overflow-x: auto` にしている。画面では横スクロールで見られるが、紙ではスクロール
 * できず右端が切れる。縮める倍率は「紙面の幅 ÷ 数式の幅」だが、CSS では長さ同士の
 * 割り算が書けず、書き出した HTML ではスクリプトも止めている。そこで書き出しの
 * スナップショットを作るときに数式の幅を測り、倍率を CSS 変数 `--print-zoom` として
 * 書き込んでおく。印刷時だけ styles/print.css がこれを `zoom` に使う。
 * 画面表示（編集画面・HTML を開いたとき）は変えない。
 *
 * 表も同じ理由で縮める。画面では列幅を内容に合わせ、はみ出すぶんは表の中で横スクロール
 * できる（theme.css）が、紙では右端が切れるため。
 */

/** 書き込む CSS 変数の名前。styles/print.css と揃える。 */
export const PRINT_ZOOM_PROPERTY = "--print-zoom";

/** 縮める対象。ブロック数式と、本文の表。 */
const TARGET_SELECTOR = ".katex-display, .milkdown-table-block table";

/** 測った値のわずかな誤差で、縮めたあとも 1px はみ出すのを避けるための余裕（px）。 */
const SAFETY_PX = 1;

/**
 * 中身の幅 `contentWidth` を、使える幅 `availableWidth` に収める倍率。収まるなら undefined。
 * 倍率は小数 3 桁に切り捨てる（切り上げると収まらないことがある）。
 */
export function printZoom(contentWidth: number, availableWidth: number): number | undefined {
  if (!(contentWidth > 0) || !(availableWidth > 0) || contentWidth <= availableWidth) {
    return undefined;
  }
  return Math.floor(((availableWidth - SAFETY_PX) / contentWidth) * 1000) / 1000;
}

/** 数式や表 1 つぶんの、レイアウトから測った値。 */
export interface PrintMetrics {
  /** これ以上は狭くならない幅（置かれた場所の幅によらない）。 */
  contentWidth: number;
  /**
   * 本文の幅に対して、それを置ける幅がどれだけ狭いか。コードブロックの余白や、
   * リスト・引用の字下げのぶん。印刷時もこのぶん狭くなる。
   */
  inset: number;
}

/**
 * レイアウトから数式の幅と字下げを測る。`display` は `.katex-display`。
 * 文書に入っている（レイアウトされている）要素でないと 0 になる。
 */
export function measureFormula(display: Element): PrintMetrics {
  // .katex-display / .katex はブロック要素で、幅が置き場所いっぱいになるので使えない。
  // 実際に文字を並べている .katex-html の子要素（KaTeX の "base"）の左端〜右端を測る。
  const parts = Array.from(display.querySelectorAll(".katex-html > *"), (part) => part.getBoundingClientRect());
  const contentWidth =
    parts.length === 0
      ? 0
      : Math.max(...parts.map((rect) => rect.right)) - Math.min(...parts.map((rect) => rect.left));
  return { contentWidth, inset: insetOf(display) };
}

/**
 * レイアウトから表の幅と字下げを測る。`table` は本文の表の `<table>`。
 * 幅は、セルの中をできるだけ折り返したときの幅（min-content）。
 */
export function measureTable(table: HTMLElement): PrintMetrics {
  const width = table.style.width;
  table.style.width = "min-content";
  const contentWidth = table.getBoundingClientRect().width;
  table.style.width = width;
  return { contentWidth, inset: insetOf(table) };
}

/** 本文の幅に対して、要素の置き場所（親）がどれだけ狭いか。 */
function insetOf(element: Element): number {
  const host = element.parentElement;
  const body = element.closest(".ProseMirror");
  return host && body ? Math.max(0, contentBoxWidth(body) - contentBoxWidth(host)) : 0;
}

function measureElement(element: HTMLElement): PrintMetrics {
  return element.matches("table") ? measureTable(element) : measureFormula(element);
}

/** 要素の内容の幅（左右の padding を除く）。 */
function contentBoxWidth(element: Element): number {
  const style = getComputedStyle(element);
  return element.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
}

/**
 * `root` の中のブロック数式と表のうち、印刷すると `printWidth` からはみ出すものに
 * `--print-zoom` を書き込む。書き込んだ数を返す。
 *
 * @param measure 寸法を測る。既定はレイアウトから測る（テストで差し替える）。
 */
export function markForPrint(
  root: ParentNode,
  printWidth: number,
  measure: (element: HTMLElement) => PrintMetrics = measureElement,
): number {
  let marked = 0;
  for (const element of root.querySelectorAll<HTMLElement>(TARGET_SELECTOR)) {
    const { contentWidth, inset } = measure(element);
    const zoom = printZoom(contentWidth, printWidth - inset);
    if (zoom === undefined) {
      element.style.removeProperty(PRINT_ZOOM_PROPERTY);
      continue;
    }
    element.style.setProperty(PRINT_ZOOM_PROPERTY, String(zoom));
    marked++;
  }
  return marked;
}

/**
 * 書き出し用の複製 `clone`（`#app` の複製で、まだ文書に入っていない）を一時的に画面外に
 * 置いてレイアウトさせ、markForPrint をかける。終わったら文書から外す。
 * 画面外で描き直した数式は元の DOM になく、複製の中でしか測れないため。
 */
export async function markForPrintInDetachedClone(
  clone: HTMLElement,
  printWidth: number,
  width: number,
): Promise<void> {
  if (!clone.querySelector(TARGET_SELECTOR)) {
    return;
  }
  const doc = clone.ownerDocument;
  const holder = doc.createElement("div");
  // visibility: hidden でもレイアウトはされるので測れる。複製は id="app" のままなので、
  // `#app .milkdown …` の CSS も画面と同じく効く（一時的に id が 2 つになるが、すぐ外す）。
  holder.style.cssText = `position: absolute; left: -100000px; top: 0; width: ${width}px; visibility: hidden; pointer-events: none;`;
  holder.setAttribute("aria-hidden", "true");
  holder.appendChild(clone);
  doc.body.appendChild(holder);
  try {
    // 画面に数式が一度も出ていないと、KaTeX のフォントはまだ読み込まれていない。代わりの
    // フォントのまま測ると実際より狭くなる（735px の数式が 646px に測れた）。レイアウトを
    // 起こしてフォントの読み込みを始めさせ、終わるのを待ってから測る。
    void holder.offsetWidth;
    await doc.fonts?.ready;
    markForPrint(clone, printWidth);
  } finally {
    holder.remove();
    clone.remove();
  }
}
