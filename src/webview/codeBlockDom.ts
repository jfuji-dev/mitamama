import { t } from "./l10n";
/**
 * Crepe のコードブロックのノードビュー DOM を直接扱うためのヘルパ。
 *
 * ProseMirror/Crepe の DOM には「この code_block の言語は何か」を示す属性が
 * 無く（CodeMirrorBlock.dom は素の `<div class="milkdown-code-block">`）、
 * 言語名は Vue コンポーネントの内部 ref としてしか存在しない。唯一 DOM 上に
 * 現れるのは .language-button のテキスト内容なので、それを手掛かりに判定する。
 */

/** 常時プレビュー表示にしているコードブロックの言語（mermaid の図 / 数式の LaTeX）。 */
const PREVIEW_ONLY_LANGUAGES = new Set(["mermaid", "latex"]);

/** コードブロックのノードビュー DOM から、表示中の言語名（小文字）を読み取る。 */
export function codeBlockLanguage(block: HTMLElement): string {
  const label = block.querySelector<HTMLElement>(".language-button");
  return (label?.textContent ?? "").trim().toLowerCase();
}

/** ルート配下の全コードブロックを、言語名つきで走査する。 */
export function forEachCodeBlock(
  root: HTMLElement,
  fn: (block: HTMLElement, language: string) => void,
): void {
  for (const block of root.querySelectorAll<HTMLElement>(".milkdown-code-block")) {
    fn(block, codeBlockLanguage(block));
  }
}

/**
 * mermaid の図、または数式（$$...$$）のコードブロックだけを見分けて
 * `.is-code-preview-block` を付け外しする。
 *
 * styles/code-preview-block.css 側はこのクラスを起点に「コードブロックの箱」を
 * 消し、描画結果だけをシームレスに見せる。
 */
export function markPreviewOnlyCodeBlock(block: HTMLElement, language: string): void {
  block.classList.toggle("is-code-preview-block", PREVIEW_ONLY_LANGUAGES.has(language));
}

/**
 * 常時プレビュー表示のコードブロックで、入力中にソース編集面が隠れて
 * 書けなくなるのを防ぐ。コードブロックのプレビューを描画する直前（Crepe の
 * renderPreview を外側から包んだ関数の中、editor.ts 参照）に呼ぶ。
 *
 * Crepe は previewOnlyByDefault のとき、プレビューが空（null）から何か
 * （ローディング表示・図・エラー表示）に変わった時点で .codemirror-host を
 * hidden にする。中身が空のブロックは null を返すのでソースが見えているが、
 * そこに 1 文字打つとプレビューが入り、入力中のエディタが隠れてフォーカスも
 * 外れる。書きかけの 1 文字目はたいてい構文エラーなので、エラー表示だけが
 * 残って続きを書けなくなっていた（#8）。
 *
 * そこで、フォーカスがソース編集面にある（＝いま入力している）ブロックが
 * 隠されたら、Crepe 標準の切り替えボタンでソース表示に戻し、フォーカスを返す。
 * 「読んでいるだけのときは図だけ見せる」既定の見た目は変えない。
 */
export function keepFocusedSourceEditorOpen(): void {
  const active = document.activeElement;
  const block = active?.closest<HTMLElement>(".milkdown-code-block.is-code-preview-block");
  const host = block?.querySelector<HTMLElement>(".codemirror-host");
  if (!block || !host?.contains(active) || host.classList.contains("hidden")) {
    return;
  }
  // Crepe（Vue）がプレビューを反映して .codemirror-host を隠すのは、この呼び出しの後。
  requestAnimationFrame(() => {
    if (!host.classList.contains("hidden")) {
      return;
    }
    block.querySelector<HTMLElement>(".preview-toggle-button")?.click();
    // ソース表示に戻るのも Vue の再描画の後なので、フォーカスはさらに次のフレームで返す。
    requestAnimationFrame(() => {
      block.querySelector<HTMLElement>(".cm-content")?.focus();
    });
  });
}

/**
 * Milkdown 標準のツールボタンにツールチップを付ける。ボタンの文字は CSS で隠している
 * （styles/code-block-tools.css）。
 */
export function labelCodeBlockTools(block: HTMLElement): void {
  setTooltip(block.querySelector(".tools .copy-button"), t("Copy code"));
  setTooltip(block.querySelector(".tools .preview-toggle-button"), t("Show / hide source editor"));
}

/** アイコンだけのボタンに名前を付ける。 */
export function setTooltip(button: Element | null, text: string): void {
  button?.setAttribute("title", text);
  button?.setAttribute("aria-label", text);
}

/**
 * コードブロックの DOM が変化したときに sync を呼ぶ。初回は同期的に1度呼ぶ。
 *
 * 言語ピッカーでの言語切り替えや、mermaid ブロック/数式ブロックの追加・削除は
 * markdownUpdated の 200ms デバウンスより速く見た目に反映したいので、
 * MutationObserver で直接 DOM の変化を見る。呼び出し頻度は
 * requestAnimationFrame で1フレームにまとめて抑える。
 */
export function onCodeBlockDomChange(root: HTMLElement, sync: () => void): void {
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  sync();
}
