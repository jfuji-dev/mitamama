import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { buildDiffDecorations, DIFF_CLASS, DIFF_HUNK_ATTR } from "../diffDecorations";

/**
 * 差分表示モード（src/diffViewPanel.ts が開く「単一画面の差分」タブ）の Webview 側。
 *
 *  - diffViewPlugin … 元の版と現在の版の差分をデコレーションとして描く。
 *    編集中は既存のデコレーションを位置だけ追従させ、少し待ってから計算し直す。
 *  - navigateDiff … 前/次の変更箇所へスクロールする（VSCode の Alt+F5 / Shift+Alt+F5）。
 *  - createOverviewRuler … 右端に変更箇所の位置を示す（VSCode の概要ルーラー）。
 *
 * 通常の WYSIWYG エディタでも常に登録されるが、元の版が渡されない限り何もしない。
 */

interface DiffPluginState {
  /** 元の版。null なら差分表示はオフ。 */
  base: Node | null;
  decorations: DecorationSet;
}

type DiffMeta = { type: "setBase"; base: Node | null } | { type: "refresh" };

const diffPluginKey = new PluginKey<DiffPluginState>("WYSIWYG_DIFF_VIEW");

/** 編集が止まってから差分を計算し直すまでの待ち時間。打鍵ごとに全文の差分を取らないため。 */
const RECOMPUTE_DELAY_MS = 150;

/**
 * @param onDecorationsChange デコレーションを描き直した後に呼ばれる（概要ルーラーの更新用）。
 */
export function createDiffViewPlugin(onDecorationsChange: () => void) {
  return $prose(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    /**
     * 編集が止まってから差分を計算し直す。
     *
     * IME の変換中（view.composing）は描き直さない。ハイライトは変換中の文字列を
     * 包む DOM を作り替えてしまうので、ブラウザが変換結果を改めて挿入し、入力した
     * 文字が二重になる。変換が確定したら compositionend 経由で描き直す。
     */
    const schedule = (view: EditorView) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!view.composing) {
          refreshDiff(view);
        }
      }, RECOMPUTE_DELAY_MS);
    };

    return new Plugin<DiffPluginState>({
      key: diffPluginKey,
      state: {
        init: () => ({ base: null, decorations: DecorationSet.empty }),
        apply(tr, value, _oldState, newState) {
          const meta = tr.getMeta(diffPluginKey) as DiffMeta | undefined;
          if (meta) {
            const base = meta.type === "setBase" ? meta.base : value.base;
            return { base, decorations: base ? decorationsFor(base, newState.doc) : DecorationSet.empty };
          }
          if (tr.docChanged && value.base) {
            return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
          }
          return value;
        },
      },
      props: {
        decorations: (state) => diffPluginKey.getState(state)?.decorations,
        handleDOMEvents: {
          compositionend: (view) => {
            schedule(view);
            return false;
          },
        },
      },
      view: () => ({
        update(view, prevState) {
          const prev = diffPluginKey.getState(prevState);
          const next = diffPluginKey.getState(view.state);
          if (prev?.decorations !== next?.decorations) {
            onDecorationsChange();
          }
          if (next?.base && !view.state.doc.eq(prevState.doc)) {
            schedule(view);
          }
        },
        destroy() {
          clearTimeout(timer);
        },
      }),
    });
  });
}

function decorationsFor(base: Node, doc: Node): DecorationSet {
  return DecorationSet.create(doc, buildDiffDecorations(base, doc).decorations);
}

/** 元の版を設定する（null で差分表示を解除）。 */
export function setDiffBase(view: EditorView, base: Node | null): void {
  view.dispatch(view.state.tr.setMeta(diffPluginKey, { type: "setBase", base } satisfies DiffMeta));
}

/** 現在の本文に対して差分を計算し直す。 */
export function refreshDiff(view: EditorView): void {
  if (diffPluginKey.getState(view.state)?.base) {
    view.dispatch(view.state.tr.setMeta(diffPluginKey, { type: "refresh" } satisfies DiffMeta));
  }
}

export type DiffNavigation = "first" | "next" | "previous";

/** ブロックに付くクラスと、概要ルーラーに出す印の色の対応。 */
const MARKER_KINDS: Record<string, string> = {
  [DIFF_CLASS.insertedBlock]: "inserted",
  [DIFF_CLASS.removedBlock]: "removed",
  [DIFF_CLASS.modifiedBlock]: "modified",
};

/** 変更箇所（ハンク）1 つの位置と大きさ（文書の先頭を 0 とした px）、および印の色。 */
interface Hunk {
  top: number;
  height: number;
  kind: string;
}

/**
 * 変更箇所をハンクごとにまとめて測る。前後の移動と概要ルーラーで共有する
 * （同じものを 2 通りに測ると、計測のコストも食い違いの余地も二重になる）。
 */
function measureHunks(root: HTMLElement): Hunk[] {
  const scrollTop = (document.scrollingElement ?? document.documentElement).scrollTop;
  const selector = Object.keys(MARKER_KINDS)
    .map((className) => `.${className}[${DIFF_HUNK_ATTR}]`)
    .join(",");
  const hunks = new Map<string, Hunk>();
  for (const element of root.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect();
    const top = rect.top + scrollTop;
    const id = element.getAttribute(DIFF_HUNK_ATTR)!;
    const known = hunks.get(id);
    if (!known) {
      // セレクタで絞ってあるので、どれか 1 つのクラスは必ず付いている。
      const kind = [...element.classList].map((className) => MARKER_KINDS[className]).find(Boolean)!;
      hunks.set(id, { top, height: rect.height, kind });
      continue;
    }
    // 1 つのハンクに複数のブロックが属することがある（表の複数行など）。
    // それらを囲む範囲にまとめ、色は一番上のブロックのものを採る。
    known.height = Math.max(known.top + known.height, top + rect.height) - Math.min(known.top, top);
    known.top = Math.min(known.top, top);
  }
  return [...hunks.values()].sort((a, b) => a.top - b.top);
}

/**
 * 変更箇所へスクロールする。現在の表示位置より下（上）にある最初の変更へ移動し、
 * 末尾（先頭）まで来たら反対側へ戻る（VSCode の差分エディタと同じ）。
 */
export function navigateDiff(root: HTMLElement, direction: DiffNavigation): void {
  const scroller = document.scrollingElement ?? document.documentElement;
  // 変更箇所は画面の上から 1/3 あたりに置く（上に少し文脈が見えるように）。
  // 文書の先頭・末尾付近ではそこまでスクロールできないので、実際に行き着く位置で比べる
  // （そうしないと、先頭付近の変更で「前へ」が同じ位置に留まり続ける）。
  const offset = Math.round(window.innerHeight / 3);
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;
  const targets = measureHunks(root).map(({ top }) => Math.min(Math.max(0, top - offset), maxScroll));
  if (targets.length === 0) {
    return;
  }
  const current = scroller.scrollTop;
  let target: number;
  switch (direction) {
    case "first":
      target = targets[0];
      break;
    case "next":
      target = targets.find((top) => top > current + 1) ?? targets[0];
      break;
    case "previous":
      target = [...targets].reverse().find((top) => top < current - 1) ?? targets[targets.length - 1];
      break;
  }
  scroller.scrollTo({ top: target });
}

/**
 * 右端の概要ルーラー。スクロールバーに重ねて、変更箇所の位置を色付きの印で示す。
 * マウス操作は下のスクロールバーへ素通しする。
 */
export function createOverviewRuler(root: HTMLElement): { element: HTMLElement; update(): void } {
  const element = document.createElement("div");
  element.className = "wysiwyg-diff-overview-ruler";
  element.setAttribute("aria-hidden", "true");

  let frame: number | undefined;
  const render = () => {
    frame = undefined;
    const height = (document.scrollingElement ?? document.documentElement).scrollHeight;
    element.replaceChildren();
    if (height <= 0) {
      return;
    }
    for (const hunk of measureHunks(root)) {
      const marker = document.createElement("div");
      marker.className = `wysiwyg-diff-overview-marker is-${hunk.kind}`;
      marker.style.top = `${(hunk.top / height) * 100}%`;
      // 細い変更が見えなくなるのを防ぐ下限（min-height）は CSS 側に持たせている。
      marker.style.height = `${(hunk.height / height) * 100}%`;
      element.appendChild(marker);
    }
  };
  const update = () => {
    if (frame === undefined) {
      frame = requestAnimationFrame(render);
    }
  };

  // mermaid 図や画像の読み込みで高さが変わると印の位置がずれるので、大きさの変化にも追従する。
  new ResizeObserver(update).observe(root);
  window.addEventListener("resize", update);

  return { element, update };
}
