import { copyImageErrorIcon, copyImageSuccessIcon } from "../icons";

/**
 * コピーできたことを知らせる表示。ボタンのアイコンを一時的にチェック（失敗時は×）に
 * 差し替え、ボタンの下にメッセージを出す。コードブロックと mermaid の画像コピーで共通。
 */

/** 通常表示へ戻すまでの待ち時間。 */
export const COPY_FEEDBACK_DURATION_MS = 1500;

interface Active {
  restore: () => void;
  timer: number;
}

const active = new WeakMap<HTMLElement, Active>();

export function showCopyFeedback(button: HTMLElement, message: string, succeeded = true): void {
  const icon = button.querySelector<HTMLElement>(".milkdown-icon");
  if (!icon) {
    return;
  }
  // 続けて押されたら前の表示を片付けてから出し直す（元のアイコンを取り違えない）。
  const previous = active.get(button);
  if (previous) {
    window.clearTimeout(previous.timer);
    previous.restore();
  }

  const original = icon.innerHTML;
  icon.innerHTML = succeeded ? copyImageSuccessIcon : copyImageErrorIcon;

  // コードブロックの中に置くと切れたり本文の DOM 監視に掛かったりするので body に置く。
  const bubble = document.createElement("div");
  bubble.className = "copy-feedback";
  bubble.setAttribute("role", "status");
  bubble.textContent = message;
  document.body.appendChild(bubble);

  // ボタンの真下・中央に置く。ボタンは右端にあるので、画面からはみ出さないよう寄せる。
  const rect = button.getBoundingClientRect();
  const maxLeft = document.documentElement.clientWidth - bubble.offsetWidth - 4;
  const left = rect.left + rect.width / 2 - bubble.offsetWidth / 2;
  bubble.style.left = `${Math.max(4, Math.min(left, maxLeft)) + window.scrollX}px`;
  bubble.style.top = `${rect.bottom + 6 + window.scrollY}px`;

  const restore = () => {
    icon.innerHTML = original;
    bubble.remove();
    active.delete(button);
  };
  active.set(button, { restore, timer: window.setTimeout(restore, COPY_FEEDBACK_DURATION_MS) });
}

let lastCopyButton: HTMLElement | undefined;

/**
 * Milkdown 標準のコードブロックの Copy ボタンを覚えておく。コピー完了の通知（onCopy）には
 * どのボタンかが含まれないので、クリックの時点で控える。
 */
export function enableCodeCopyFeedback(root: HTMLElement): void {
  root.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      lastCopyButton = target?.closest<HTMLElement>(".milkdown-code-block .copy-button") ?? lastCopyButton;
    },
    true,
  );
}

/** コードブロックのコピーが成功したときに呼ぶ。 */
export function showCodeCopied(): void {
  if (lastCopyButton) {
    showCopyFeedback(lastCopyButton, "Code block copied");
  }
}
