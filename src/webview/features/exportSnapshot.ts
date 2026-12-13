import type { LanguageDescription } from "@codemirror/language";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { ExportSnapshot } from "../../messages";
import type { ExportColorMode } from "../../previewStyles";
import { markPreviewOnlyCodeBlock } from "../codeBlockDom";
import type { CodePreviewRenderer } from "../editor";
import { applyColorModeToBody, applyPaletteToStyle, exportPalette } from "../exportPalette";
import { sanitizeSvg } from "../sanitizeSvg";
import { exportCodeHighlightCss, renderCodeBlockForExport } from "./exportCodeBlock";
import { markForPrintInDetachedClone } from "./exportPrintZoom";
import { IMAGE_ERROR_ATTRIBUTE } from "./imageError";
import { isMermaidLanguage, renderMermaidForExport } from "./mermaid";

/**
 * HTML 書き出し用に、いま画面に描画されている本文を取り出す。
 *
 * Markdown を描画し直すのではなく、描画済みの DOM を複製して使う。そのため
 * mermaid 図・数式・プレビュースタイルは画面と同じ見た目になる（styles/print.css と
 * 同じ「画面に見えている通り」の方針）。複製から編集用の UI を取り除き、
 * スタイルシートと VSCode のテーマ変数を添えて拡張側に渡す。
 *
 * ただし Crepe はコードブロックを画面に入っている間だけ描画する（画面外のものは
 * ソースをそのまま入れた `.milkdown-code-block-placeholder` になる）。画面外の
 * mermaid 図や数式ブロックは、画面のプレビューと同じ renderPreview で描き直す。
 * 普通のコードブロックは画面内外を問わず、色分けした静的な HTML に描き直す
 * （features/exportCodeBlock.ts）。
 */
export async function createExportSnapshot(options: {
  root: HTMLElement;
  withView: <T>(fn: (view: EditorView) => T) => T | undefined;
  renderPreview: CodePreviewRenderer | undefined;
  codeLanguages: readonly LanguageDescription[];
  colorMode: ExportColorMode;
  /** 印刷したときの本文の幅（CSS px）。はみ出すブロック数式と表に縮める倍率を書き込む（features/exportPrintZoom.ts）。 */
  printWidth: number;
}): Promise<ExportSnapshot> {
  const { root, withView, renderPreview, codeLanguages, colorMode, printWidth } = options;
  // "light" / "dark" のときは、本文の配色（--vscode-* 変数）を配色表の値で上書きし、
  // 色が SVG に焼き込まれている mermaid 図は画面内のものも含めて同じ表の色で描き直す。
  const palette = exportPalette(colorMode);
  const darkMode = colorMode === "dark";
  await waitForMermaidRendering(root);
  const codeBlocks = withView(collectCodeBlocks) ?? new Map<Element, CodeBlockInfo>();
  const clone = await cloneForExport(root, {
    codeBlocks,
    renderPreview: async (language, source) => {
      if (palette && isMermaidLanguage(language)) {
        return renderMermaidForExport(source, palette, darkMode);
      }
      return renderPreview ? renderPreviewHtml(renderPreview, language, source) : null;
    },
    rerender: palette ? (info) => isMermaidLanguage(info.language) : undefined,
    renderCode: (info) => renderCodeBlockForExport(document, info.source, info.language, codeLanguages),
  });
  await markForPrintInDetachedClone(clone, printWidth, root.clientWidth);
  const htmlStyle = document.documentElement.getAttribute("style") ?? "";
  const bodyAttributes = Object.fromEntries(
    Array.from(document.body.attributes, (attr) => [attr.name, attr.value]),
  );
  return {
    bodyHtml: clone.innerHTML,
    // 描き直したコードブロックの色分けの CSS も添える
    styleSheets: [...collectStyleSheets(document), { css: exportCodeHighlightCss() }],
    htmlStyle: palette ? applyPaletteToStyle(htmlStyle, palette) : htmlStyle,
    bodyAttributes: palette ? applyColorModeToBody(bodyAttributes, darkMode ? "dark" : "light") : bodyAttributes,
  };
}

/** ProseMirror の文書から取った、コードブロックの言語と全文。 */
export interface CodeBlockInfo {
  language: string;
  source: string;
}

/**
 * 書き出しに載せない編集用の UI。styles/print.css で印刷時に隠しているものと同じ。
 * 書き出した HTML は画面でも見るので、CSS で隠すのではなく要素ごと取り除く。
 */
const EDITING_UI_SELECTOR = [
  ".milkdown-block-handle",
  ".milkdown-slash-menu",
  ".milkdown-link-preview",
  ".milkdown-link-edit",
  ".milkdown-toolbar",
  ".language-picker",
  ".milkdown-code-block .tools",
  ".preview-panel .preview-label",
  ".preview-panel .preview-divider",
  // フロントマターは本文ではなくメタデータ（印刷時と同じく出さない）
  ".frontmatter",
  ".milkdown-table-block .handle",
  ".cell-handle",
  ".line-handle",
  ".drag-preview",
  ".image-wrapper .operation",
  ".image-resize-handle",
  ".empty-image-inline",
  ".image-edit",
  ".crepe-drop-cursor",
  ".ProseMirror-gapcursor",
  '[class*="prosemirror-virtual-cursor"]',
  // CodeMirror のカーソルと選択範囲の描画層
  ".cm-cursorLayer",
  ".cm-selectionLayer",
  // いま隠れている側（常時プレビューのブロックのソース、またはプレビュー）
  ".milkdown-code-block .hidden",
].join(",");

/** 編集のための属性。書き出した HTML では意味を持たない。 */
const EDITING_ATTRIBUTES = ["contenteditable", "draggable", "data-vscode-context"];

/**
 * `root`（`#app`）を複製し、書き出し用に整える。元の DOM には触らない。
 *
 * @param options.codeBlocks コードブロックのノードビュー DOM（`.milkdown-code-block`）から
 *   その言語と全文への対応。
 * @param options.renderPreview 言語と全文からプレビューの HTML を返す。プレビューを
 *   持たない言語（普通のコード）や描画に失敗したときは null。
 * @param options.rerender 画面内で描画済みでも描き直すブロック（配色を変えて書き出す mermaid）。
 * @param options.renderCode 普通のコードブロックの中身を作る（features/exportCodeBlock.ts）。
 */
export async function cloneForExport(
  root: HTMLElement,
  options: {
    codeBlocks: Map<Element, CodeBlockInfo>;
    renderPreview?: (language: string, source: string) => Promise<string | null>;
    rerender?: (info: CodeBlockInfo) => boolean;
    renderCode?: (info: CodeBlockInfo) => Promise<HTMLElement>;
  },
): Promise<HTMLElement> {
  const clone = root.cloneNode(true) as HTMLElement;

  // 複製の前後で .milkdown-code-block の並び順は同じなので、位置で元の要素と対応させる。
  const originals = root.querySelectorAll(".milkdown-code-block");
  const blocks = Array.from(clone.querySelectorAll(".milkdown-code-block"));
  for (const [index, block] of blocks.entries()) {
    const info = options.codeBlocks.get(originals[index]);
    if (!info) {
      continue;
    }
    const offscreen = block.querySelector(".milkdown-code-block-placeholder") !== null;
    if (offscreen || options.rerender?.(info)) {
      // 画面外で Crepe が描画していないブロック（と、配色を変えるため描き直すブロック）。
      // プレビューを持つ言語（mermaid・数式）なら描き直す。
      const preview = await options.renderPreview?.(info.language, info.source);
      if (preview) {
        replaceWithPreview(block as HTMLElement, info.language, preview);
        continue;
      }
    }
    if (!offscreen && block.classList.contains("is-code-preview-block")) {
      // 画面内で描画済みの図・数式はそのまま使う
      continue;
    }
    // 普通のコードは、画面内外を問わず静的な HTML に描き直して見た目を揃える
    // （画面外は placeholder、画面内も見えている行だけ・編集用の表示つきの CodeMirror のため）。
    if (options.renderCode) {
      block.replaceChildren(await options.renderCode(info));
      block.classList.add("is-export-code");
    }
  }

  for (const element of clone.querySelectorAll(EDITING_UI_SELECTOR)) {
    element.remove();
  }
  for (const element of [clone, ...clone.querySelectorAll("*")]) {
    for (const name of EDITING_ATTRIBUTES) {
      element.removeAttribute(name);
    }
  }
  // 改ページの編集用の目印を外す。要素は残し、印刷時の改ページに使う（styles/page-break.css）。
  for (const element of clone.querySelectorAll(".page-break-marker")) {
    element.classList.remove("page-break-marker", "ProseMirror-selectednode");
    element.removeAttribute("data-label");
  }
  // 読み込めない画像の表示は編集中に気づくためのもの。書き出しには載せない。
  for (const element of clone.querySelectorAll(`[${IMAGE_ERROR_ATTRIBUTE}]`)) {
    element.removeAttribute(IMAGE_ERROR_ATTRIBUTE);
  }
  // 空段落のプレースホルダ（"/" でコマンド、等）は ::before に出るのでクラスごと外す。
  for (const element of clone.querySelectorAll(".crepe-placeholder")) {
    element.classList.remove("crepe-placeholder");
  }
  return clone;
}

/**
 * 画面外のコードブロックの中身を、描画済みのブロックと同じ DOM 構造
 * （`.preview-panel > .preview`、@milkdown/components の PreviewPanel）の
 * プレビューに置き換える。styles/ の CSS がそのまま効くようにするため。
 */
function replaceWithPreview(block: HTMLElement, language: string, html: string): void {
  const doc = block.ownerDocument;
  const panel = doc.createElement("div");
  panel.className = "preview-panel";
  const preview = doc.createElement("div");
  preview.className = "preview";
  // Crepe の PreviewPanel と同じく、サニタイズしてから入れる。
  preview.innerHTML = sanitizeSvg(html);
  panel.appendChild(preview);
  block.replaceChildren(panel);
  markPreviewOnlyCodeBlock(block, language.trim().toLowerCase());
}

/** ProseMirror の文書から、各コードブロックのノードビュー DOM と、その言語・全文の対応を作る。 */
export function collectCodeBlocks(view: EditorView): Map<Element, CodeBlockInfo> {
  const blocks = new Map<Element, CodeBlockInfo>();
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== "code_block") {
      return true;
    }
    const dom = view.nodeDOM(pos);
    if (dom instanceof Element) {
      blocks.set(dom, { language: String(node.attrs.language ?? ""), source: node.textContent });
    }
    return false;
  });
  return blocks;
}

/** 1 つのプレビューの描画を待つ上限。過ぎたらそのブロックはソースのまま出す。 */
const PREVIEW_TIMEOUT_MS = 15_000;

/**
 * Crepe の renderPreview の呼び出し規約を Promise にする。
 *
 *  - 文字列 / 要素を返したら、それがプレビュー（数式は同期的にこちら）
 *  - null を返したら、プレビューを持たない言語
 *  - undefined を返したら非同期で、後から applyPreview が呼ばれる（mermaid）。
 *    最初にローディング表示（mermaidRenderer.ts の renderMermaidLoading）が来るので、
 *    それは読み飛ばして、図かエラー表示が来るのを待つ
 */
export function renderPreviewHtml(
  render: CodePreviewRenderer,
  language: string,
  source: string,
  timeoutMs = PREVIEW_TIMEOUT_MS,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }
    };
    const toHtml = (value: null | string | HTMLElement) =>
      value === null ? null : typeof value === "string" ? value : value.outerHTML;
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const result = render(language, source, (value) => {
        const html = toHtml(value);
        if (html !== null && html.includes("mermaid-preview-loading")) {
          return;
        }
        finish(html);
      });
      if (result !== undefined) {
        finish(toHtml(result));
      }
    } catch {
      finish(null);
    }
  });
}

/**
 * 文書のスタイルシートを適用順に集める。
 *
 * VSCode の既定スタイルや CodeMirror が実行時に入れる `<style>` は中身を読めるが、
 * 拡張の dist/webview.css は別オリジン扱いで cssRules を読めない（SecurityError）。
 * そちらは href だけを渡し、拡張側がディスクから読む。
 */
export function collectStyleSheets(doc: Document): ExportSnapshot["styleSheets"] {
  const sheets = [...Array.from(doc.styleSheets), ...(doc.adoptedStyleSheets ?? [])];
  const result: ExportSnapshot["styleSheets"] = [];
  for (const sheet of sheets) {
    try {
      result.push({ css: Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n") });
    } catch {
      if (sheet.href) {
        result.push({ href: sheet.href });
      }
    }
  }
  return result;
}

/** 画面内の mermaid の描画中（ローディング表示）のブロックが無くなるまで待つ。上限で諦める。 */
async function waitForMermaidRendering(root: HTMLElement, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (root.querySelector(".mermaid-preview-loading") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
