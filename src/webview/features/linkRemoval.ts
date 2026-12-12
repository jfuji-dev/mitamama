import type { Ctx } from "@milkdown/kit/ctx";
import { editorViewCtx } from "@milkdown/kit/core";
import { linkTooltipAPI, linkTooltipConfig, linkTooltipState } from "@milkdown/kit/component/link-tooltip";
import { linkSchema } from "@milkdown/kit/preset/commonmark";
import type { Mark, MarkType, Node } from "@milkdown/kit/prose/model";
import { Plugin } from "@milkdown/kit/prose/state";
import { AddMarkStep } from "@milkdown/kit/prose/transform";
import { $prose } from "@milkdown/kit/utils";
import { t } from "../l10n";

/**
 * リンクを確実に解除できるようにする（#28）。
 *
 * Crepe 標準のリンク操作（選択ツールバーのリンクボタンと、リンクに乗せると出るツールチップ）は、
 * 解除するつもりの操作がリンクの編集になってしまうことがあった。
 *
 *  - 解除の範囲が、選択した文字や、マウスの下のテキストノード 1 つだけ。リンクの一部を選んで
 *    解除すると残りがリンクのまま残り、もう一度ボタンを押すと今度は URL の入力欄が開く
 *  - ボタンをダブルクリックすると、1 回目で解除され、2 回目で URL の入力欄が開く
 *  - URL の入力欄を空にして確定すると、解除ではなく `[文字]()` になる
 *
 * ここでは、解除・編集を常にリンク全体に効かせ、空の URL での確定を解除として扱う。
 */

/** 解除した直後の「リンクを追加」を無視する時間（ms）。ダブルクリックの 2 回目を拾わないため。 */
const IGNORE_ADD_AFTER_REMOVE_MS = 500;

export interface LinkRange {
  from: number;
  to: number;
}

/**
 * `from`〜`to` に少しでもかかるリンクを、すべて端まで含む範囲。なければ undefined。
 * 途中に太字などがあるリンクは複数のテキストノードに分かれるので、同じリンクが続くかぎり繋げる。
 */
export function expandToLinks(doc: Node, from: number, to: number, type: MarkType): LinkRange | undefined {
  let result: LinkRange | undefined;
  doc.nodesBetween(from, to, (block, blockPos) => {
    if (!block.isTextblock) {
      return true;
    }
    let run: (LinkRange & { mark: Mark }) | undefined;
    const finishRun = () => {
      if (run && run.to > from && run.from < to) {
        result = { from: Math.min(result?.from ?? run.from, run.from), to: Math.max(result?.to ?? run.to, run.to) };
      }
      run = undefined;
    };
    block.forEach((child, offset) => {
      const start = blockPos + 1 + offset;
      const mark = type.isInSet(child.marks);
      if (!mark || !run?.mark.eq(mark)) {
        finishRun();
      }
      if (mark) {
        run = { from: run?.from ?? start, to: start + child.nodeSize, mark };
      }
    });
    finishRun();
    return false;
  });
  return result;
}

/** Crepe のリンク操作（linkTooltipAPI）を包む。Crepe の設定が済んだあとに呼ぶ。 */
export function configureLinkRemoval(ctx: Ctx): void {
  let removedAt = Number.NEGATIVE_INFINITY;
  const expand = (from: number, to: number): LinkRange =>
    expandToLinks(ctx.get(editorViewCtx).state.doc, from, to, linkSchema.type(ctx)) ?? { from, to };

  ctx.update(linkTooltipAPI.key, (api) => ({
    addLink: (from, to) => {
      if (performance.now() - removedAt < IGNORE_ADD_AFTER_REMOVE_MS) {
        return;
      }
      api.addLink(from, to);
    },
    editLink: (mark, from, to) => {
      const range = expand(from, to);
      api.editLink(mark, range.from, range.to);
    },
    removeLink: (from, to) => {
      const range = expand(from, to);
      api.removeLink(range.from, range.to);
      removedAt = performance.now();
    },
  }));

  ctx.update(linkTooltipConfig.key, (config) => ({
    ...config,
    linkIcon: withTitle(config.linkIcon, t("Copy link")),
    editButton: withTitle(config.editButton, t("Edit link")),
    removeButton: withTitle(config.removeButton, t("Remove link")),
    inputPlaceholder: t("Paste link (empty to remove)"),
  }));
}

/** アイコンの SVG に、マウスを乗せると出る説明を付ける（ボタン自体には属性を足せないため）。 */
function withTitle(svg: string, title: string): string {
  return svg.replace(/<svg[^>]*>/, (tag) => `${tag}<title>${title}</title>`);
}

/**
 * URL の入力欄を空にして確定したときに、空のリンクを付ける代わりに解除する。
 * ファイルに元からある `[文字]()` は、読み込みでは AddMarkStep を通らないので変わらない。
 */
export const emptyLinkRemovalPlugin = $prose((ctx) => {
  const type = linkSchema.type(ctx);
  return new Plugin({
    appendTransaction: (transactions, _oldState, newState) => {
      const tr = newState.tr;
      for (const [index, transaction] of transactions.entries()) {
        for (const [stepIndex, step] of transaction.steps.entries()) {
          if (!(step instanceof AddMarkStep) || step.mark.type !== type || step.mark.attrs.href !== "") {
            continue;
          }
          let { from, to } = step;
          const maps = [
            ...transaction.mapping.maps.slice(stepIndex + 1),
            ...transactions.slice(index + 1).flatMap((later) => later.mapping.maps),
          ];
          for (const map of maps) {
            from = map.map(from, 1);
            to = map.map(to, -1);
          }
          if (from < to) {
            tr.removeMark(from, to, step.mark);
          }
        }
      }
      return tr.docChanged ? tr : null;
    },
  });
});

/**
 * 同じリンクの中でマウスを動かしても、出ているツールチップを動かさない。
 *
 * Crepe はマウスの下のテキストノードに合わせてツールチップを置き直すので、途中に太字などがある
 * リンクでは、ボタンへ向かう間にボタンのほうが動いてしまう。
 */
export const stableLinkTooltipPlugin = $prose((ctx) => {
  const type = linkSchema.type(ctx);
  return new Plugin({
    view: (view) => {
      let shown: LinkRange | undefined;
      const onMouseMove = (event: MouseEvent) => {
        const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
        if (!anchor || !view.dom.contains(anchor)) {
          shown = undefined;
          return;
        }
        const pos = view.posAtDOM(anchor, 0);
        const range = expandToLinks(view.state.doc, pos, pos + 1, type);
        const visible =
          ctx.get(linkTooltipState.key).mode === "preview" &&
          view.dom.parentElement?.querySelector('.milkdown-link-preview[data-show="true"]');
        if (visible && range && shown && range.from === shown.from && range.to === shown.to) {
          event.stopPropagation();
          return;
        }
        shown = range;
      };
      // Crepe の処理（view.dom に付く mousemove）より先に見るため、キャプチャ段階で受ける。
      view.dom.addEventListener("mousemove", onMouseMove, true);
      return { destroy: () => view.dom.removeEventListener("mousemove", onMouseMove, true) };
    },
  });
});
