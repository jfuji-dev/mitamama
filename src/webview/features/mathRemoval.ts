import { AttrStep } from "@milkdown/kit/prose/transform";
import { NodeSelection, Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { setTooltip } from "../codeBlockDom";
import { removeMathIcon } from "../icons";
import { t } from "../l10n";

/**
 * 文中の数式（`$x^2$`）を解除できるようにする（#31）。
 *
 * 選択ツールバーの Σ でも解除できるが、ツールバーは数式だけを選んだ状態では出ないので、
 * 前後の文字ごと選ばないと押せない。数式をクリックすると出る編集欄に、解除のボタンを足す。
 * あわせて、編集欄を空にして確定したときは、空の数式（`$$`）を残さず数式ごと消す。
 */

/** Crepe の文中の数式のノード名（@milkdown/crepe の feature/latex）。 */
const MATH_INLINE = "math_inline";

/** Crepe が作る、数式の編集欄。 */
const EDIT_BOX_SELECTOR = ".milkdown-latex-inline-edit";

/**
 * 選択中の数式を、ふつうの文字に戻す。
 *
 * @param value 残す文字。省略すると数式の今の値。編集欄で書きかけの内容を渡せるようにしてある。
 */
export function removeSelectedMath(view: EditorView, value?: string): boolean {
  const { selection, schema, tr } = view.state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== MATH_INLINE) {
    return false;
  }
  const { from, to, node } = selection;
  const text = value ?? String(node.attrs.value);
  if (text) {
    tr.replaceWith(from, to, schema.text(text, node.marks));
  } else {
    tr.delete(from, to);
  }
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + text.length)));
  return true;
}

/** 数式の編集欄に「数式を解除」ボタンを足し、空にして確定した数式を消す。 */
export const mathRemovalPlugin = $prose(
  () =>
    new Plugin({
      view: (view) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "remove-math-button";
        button.innerHTML = removeMathIcon;
        setTooltip(button, t("Remove math"));
        // 押したときにフォーカスが移って編集欄が閉じないようにする
        button.addEventListener("pointerdown", (event) => event.preventDefault());
        button.addEventListener("click", () => {
          const editing = button.closest(EDIT_BOX_SELECTOR)?.querySelector(".ProseMirror")?.textContent;
          if (removeSelectedMath(view, editing ?? undefined)) {
            view.focus();
          }
        });
        // 編集欄は Crepe が 1 つだけ作って使い回すので、見つけたときに 1 度足せばよい。
        const attach = () => {
          if (!button.isConnected) {
            view.dom.parentElement?.querySelector(EDIT_BOX_SELECTOR)?.append(button);
          }
        };
        return { update: attach, destroy: () => button.remove() };
      },
      appendTransaction: (transactions, _oldState, newState) => {
        const emptied = transactions.some((transaction) =>
          transaction.steps.some(
            (step) => step instanceof AttrStep && step.attr === "value" && !String(step.value).trim(),
          ),
        );
        if (!emptied) {
          return null;
        }
        const tr = newState.tr;
        newState.doc.descendants((node, pos) => {
          if (node.type.name === MATH_INLINE && !String(node.attrs.value).trim()) {
            tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + node.nodeSize));
          }
        });
        return tr.docChanged ? tr : null;
      },
    }),
);
