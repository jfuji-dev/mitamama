// @vitest-environment jsdom
import { defaultValueCtx, Editor, editorViewCtx, parserCtx, rootCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import type { EditorView } from "@milkdown/kit/prose/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIFF_CLASS, DIFF_HUNK_ATTR } from "../../src/webview/diffDecorations";
import {
  createDiffViewPlugin,
  createOverviewRuler,
  navigateDiff,
  setDiffBase,
} from "../../src/webview/features/diffView";

describe("createDiffViewPlugin", () => {
  const RECOMPUTE_DELAY_MS = 150;

  let view: EditorView;
  /** view.composing を差し替えるためのフラグ（IME の変換中かどうか）。 */
  let composing: boolean;

  beforeEach(async () => {
    composing = false;
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, document.createElement("div"));
        ctx.set(defaultValueCtx, "本文\n");
      })
      .use(commonmark)
      .use(createDiffViewPlugin(() => {}));
    await editor.create();
    view = editor.ctx.get(editorViewCtx);
    Object.defineProperty(view, "composing", { get: () => composing });
    // 元の版は現在の本文と同じ（= 差分なし）にしておく。
    setDiffBase(view, editor.ctx.get(parserCtx)("本文\n"));
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    view.destroy();
  });

  /** エディタに実際に描かれている差分ハイライトのクラス名。 */
  function decoratedClasses(): string[] {
    return [...view.dom.querySelectorAll("[class^='wysiwyg-diff-']")].map((element) => element.className);
  }

  /** 本文の末尾に 1 文字入れる（IME 変換中の入力も ProseMirror には同じ形で届く）。 */
  function type(text: string): void {
    view.dispatch(view.state.tr.insertText(text, view.state.doc.content.size - 1));
  }

  it("編集が止まると差分を描き直す", () => {
    type("です");
    vi.advanceTimersByTime(RECOMPUTE_DELAY_MS);
    expect(decoratedClasses()).toContain(DIFF_CLASS.insertedText);
  });

  it("IME の変換中は描き直さない（変換中の文字列の DOM を作り替えると入力が二重になる）", () => {
    composing = true;
    type("です");
    vi.advanceTimersByTime(RECOMPUTE_DELAY_MS * 10);
    expect(decoratedClasses()).toEqual([]);
  });

  it("変換が確定したら描き直す", () => {
    composing = true;
    type("です");
    vi.advanceTimersByTime(RECOMPUTE_DELAY_MS * 10);

    composing = false;
    view.dom.dispatchEvent(new Event("compositionend"));
    vi.advanceTimersByTime(RECOMPUTE_DELAY_MS);
    expect(decoratedClasses()).toContain(DIFF_CLASS.insertedText);
  });
});

/*
 * 以下は変更箇所の計測（measureHunks）を使う 2 つの機能。
 * jsdom は要素の大きさを持たないので、スクロール位置と各要素の矩形を自前で与える。
 */

const VIEWPORT = 600;
const DOC_HEIGHT = 3000;
/** navigateDiff が変更箇所を置く位置（画面の上から 1/3）。 */
const OFFSET = Math.round(VIEWPORT / 3);

let root: HTMLElement;
let scroller: Element;

beforeEach(() => {
  root = document.createElement("div");
  scroller = document.scrollingElement ?? document.documentElement;
  let scrollTop = 0;
  Object.defineProperty(window, "innerHeight", { value: VIEWPORT, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { value: DOC_HEIGHT, configurable: true });
  Object.defineProperty(scroller, "clientHeight", { value: VIEWPORT, configurable: true });
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
    configurable: true,
  });
  scroller.scrollTo = (options) => {
    scrollTop = (options as ScrollToOptions).top ?? 0;
  };
});

/**
 * 変更箇所のブロックを 1 つ足す。
 * @param hunk ハンクの通し番号。同じ番号を渡せば 1 つの変更箇所として扱われる。
 */
function addBlock(options: { hunk: number; className: string; top: number; height: number }): void {
  const element = document.createElement("div");
  element.className = options.className;
  element.setAttribute(DIFF_HUNK_ATTR, String(options.hunk));
  // 画面に対する位置を返す（スクロールするとその分だけ上にずれる）。
  element.getBoundingClientRect = () =>
    ({ top: options.top - scroller.scrollTop, height: options.height }) as DOMRect;
  root.appendChild(element);
}

describe("navigateDiff", () => {
  beforeEach(() => {
    addBlock({ hunk: 0, className: DIFF_CLASS.modifiedBlock, top: 500, height: 20 });
    addBlock({ hunk: 1, className: DIFF_CLASS.insertedBlock, top: 1500, height: 20 });
  });

  it("開いた直後は最初の変更箇所を見せる", () => {
    navigateDiff(root, "first");
    expect(scroller.scrollTop).toBe(500 - OFFSET);
  });

  it("次の変更箇所へ進み、末尾まで来たら先頭へ戻る", () => {
    navigateDiff(root, "next");
    expect(scroller.scrollTop).toBe(500 - OFFSET);
    navigateDiff(root, "next");
    expect(scroller.scrollTop).toBe(1500 - OFFSET);
    navigateDiff(root, "next");
    expect(scroller.scrollTop).toBe(500 - OFFSET);
  });

  it("前の変更箇所へ戻り、先頭まで来たら末尾へ回る", () => {
    scroller.scrollTop = 1500 - OFFSET;
    navigateDiff(root, "previous");
    expect(scroller.scrollTop).toBe(500 - OFFSET);
    navigateDiff(root, "previous");
    expect(scroller.scrollTop).toBe(1500 - OFFSET);
  });

  it("同じハンクに属するブロック（表の複数行など）は 1 箇所として扱う", () => {
    addBlock({ hunk: 1, className: DIFF_CLASS.insertedBlock, top: 1520, height: 20 });
    addBlock({ hunk: 1, className: DIFF_CLASS.insertedBlock, top: 1540, height: 20 });
    navigateDiff(root, "next");
    navigateDiff(root, "next");
    // 2 つ目のハンクの先頭に着き、次は先頭へ戻る（行ごとに止まらない）。
    expect(scroller.scrollTop).toBe(1500 - OFFSET);
    navigateDiff(root, "next");
    expect(scroller.scrollTop).toBe(500 - OFFSET);
  });

  it("変更箇所が無ければ何もしない", () => {
    navigateDiff(document.createElement("div"), "next");
    expect(scroller.scrollTop).toBe(0);
  });
});

describe("createOverviewRuler", () => {
  /** 印を描き直して、色と位置（文書全体に対する %）を読み出す。 */
  async function markers(): Promise<{ kind: string; top: string; height: string }[]> {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const ruler = createOverviewRuler(root);
    ruler.update();
    await new Promise(requestAnimationFrame);
    return [...ruler.element.children].map((marker) => ({
      kind: marker.className.replace("wysiwyg-diff-overview-marker is-", ""),
      top: (marker as HTMLElement).style.top,
      height: (marker as HTMLElement).style.height,
    }));
  }

  it("変更箇所の種類ごとの色と、文書全体に対する位置で印を描く", async () => {
    addBlock({ hunk: 0, className: DIFF_CLASS.removedBlock, top: 300, height: 30 });
    addBlock({ hunk: 1, className: DIFF_CLASS.insertedBlock, top: 1500, height: 60 });
    expect(await markers()).toEqual([
      { kind: "removed", top: "10%", height: "1%" },
      { kind: "inserted", top: "50%", height: "2%" },
    ]);
  });

  it("同じハンクのブロックは 1 つの印にまとめる（表の行ごとに印を並べない）", async () => {
    addBlock({ hunk: 0, className: DIFF_CLASS.insertedBlock, top: 300, height: 30 });
    addBlock({ hunk: 0, className: DIFF_CLASS.insertedBlock, top: 330, height: 30 });
    addBlock({ hunk: 0, className: DIFF_CLASS.insertedBlock, top: 360, height: 30 });
    expect(await markers()).toEqual([{ kind: "inserted", top: "10%", height: "3%" }]);
  });

  it("変更箇所が無ければ印を描かない", async () => {
    expect(await markers()).toEqual([]);
  });
});
