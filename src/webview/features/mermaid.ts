import { t } from "../l10n";
import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx } from "@milkdown/kit/core";
import {
  addBlockTypeCommand,
  clearTextInCurrentBlockCommand,
  codeBlockSchema,
} from "@milkdown/kit/preset/commonmark";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  DEFAULT_MERMAID_COPY_THEME,
  isMermaidCopyTheme,
  type PreviewStyleState,
} from "../../previewStyles";
import { copyImageIcon, openInEditorIcon } from "../icons";
import { showCopyFeedback } from "./copyFeedback";
import { setTooltip } from "../codeBlockDom";

/**
 * mermaid ブロックを Crepe のコードブロックに載せるための繋ぎ込み。
 *
 * 実際の描画・PNG 化は ../mermaidRenderer が持つ。mermaid 本体（+ 図の種類
 * ごとの内部モジュール）はそこそこ重いので、このモジュールは型だけを静的に
 * 参照し、実体は最初に mermaid ブロックが現れたときに動的 import する
 * （静的 import にすると esbuild が main チャンクへ取り込んでしまう）。
 */
type MermaidRenderer = typeof import("../mermaidRenderer");

const MERMAID_LANGUAGE = "mermaid";

/** レンダリング済みの mermaid SVG が置かれる、コードブロック内のプレビュー欄。 */
const PREVIEW_SELECTOR = ".preview-panel .preview";

let renderer: MermaidRenderer | undefined;
let rendererLoading: Promise<MermaidRenderer> | undefined;
/** mermaidRenderer の読み込み完了時に一度だけ呼ぶ処理（enableMermaidThemeTracking が使う）。 */
let loadRendererHook: ((mod: MermaidRenderer) => void) | undefined;

/** mermaidRenderer を（必要なら読み込んで）返す。 */
function loadRenderer(): Promise<MermaidRenderer> {
  rendererLoading ??= import("../mermaidRenderer").then(
    (mod) => {
      renderer = mod;
      loadRendererHook?.(mod);
      return mod;
    },
    (error: unknown) => {
      // 次の機会に読み込み直せるよう、失敗したら覚えておかない。
      rendererLoading = undefined;
      throw error;
    },
  );
  return rendererLoading;
}

/**
 * Crepe の CodeMirror 機能に渡す renderPreview。言語が mermaid のときだけ
 * プレビュー欄に SVG を描画する。
 *
 * 戻り値なし（undefined）は「非同期でこれから applyPreview する」という
 * Crepe 側の規約。Crepe はこの状態で preview が未設定（null）のときだけ既定の
 * ローディング表示を出すため、前回の描画結果（SVG やエラー表示）が残っている
 * ブロックを再描画する際はそれが残ったままになる。mermaidRenderer の動的
 * import や renderQueue（直列化）待ちの間、古い内容やエラー表示が一瞬
 * 見えてしまうのを防ぐため、ここで非同期処理の開始前に明示的に
 * ローディング表示へ差し替える。
 * null を返すと mermaid 以外の言語ではプレビュー切り替えボタン自体が出ない。
 */
export function renderMermaidPreview(
  language: string,
  content: string,
  applyPreview: (value: null | string | HTMLElement) => void,
): void | null {
  if (language.trim().toLowerCase() !== MERMAID_LANGUAGE) {
    return null;
  }
  const source = content.trim();
  if (!source) {
    return null;
  }
  void loadRenderer().then(
    (mod) => {
      applyPreview(mod.renderMermaidLoading());
      return mod.renderMermaidToSvg(source).then(applyPreview, (error: unknown) => {
        applyPreview(mod.renderMermaidError(error));
      });
    },
    () => {
      // モジュール自体の読み込みに失敗した場合は次回の再描画に賭ける。
    },
  );
}

/** スラッシュメニューから、言語が mermaid の空のコードブロックを挿入する。 */
export function insertMermaidBlock(ctx: Ctx): void {
  const commands = ctx.get(commandsCtx);
  commands.call(clearTextInCurrentBlockCommand.key);
  commands.call(addBlockTypeCommand.key, {
    nodeType: codeBlockSchema.type(ctx),
    attrs: { language: MERMAID_LANGUAGE },
  });
}

/** コードブロックの言語が mermaid かどうか。 */
export function isMermaidLanguage(language: string): boolean {
  return language.trim().toLowerCase() === MERMAID_LANGUAGE;
}

/**
 * HTML / PDF の書き出し用に、配色を差し替えて描画する（features/exportSnapshot.ts が使う）。
 * 構文エラーならプレビュー欄と同じエラー表示の HTML、中身が空なら null。
 */
export async function renderMermaidForExport(
  source: string,
  palette: Readonly<Record<string, string>>,
  darkMode: boolean,
): Promise<string | null> {
  const trimmed = source.trim();
  if (!trimmed) {
    return null;
  }
  const mod = await loadRenderer();
  try {
    return await mod.renderMermaidWithThemeVariables(trimmed, mod.themeVariablesFromPalette(palette, darkMode));
  } catch (error: unknown) {
    return mod.renderMermaidError(error);
  }
}

/**
 * mermaid 図の見た目（look）・レイアウトエンジン（layout）・配色の変更を mermaid の
 * 描画設定へ反映する。mermaid が一度も使われていなければ何もしない
 * （遅延読み込みのまま）。
 */
export function configureLoadedMermaidSettings({ mermaidLook, mermaidLayout, mermaidColorMode }: PreviewStyleState): void {
  renderer?.configureMermaidLook(mermaidLook, mermaidLayout, mermaidColorMode);
}

/**
 * VSCode のカラーテーマ変更に合わせて mermaid 図を再描画する（配色がテーマ由来のため）。
 * mermaid が未読み込みなら、読み込まれた時点で監視を始める。
 */
export function enableMermaidThemeTracking(withView: <T>(fn: (view: EditorView) => T) => T | undefined): void {
  const track = (mod: MermaidRenderer) => {
    mod.onMermaidThemeChange(() => void refreshMermaidPreviews(withView));
  };
  if (renderer) {
    track(renderer);
    return;
  }
  loadRendererHook = (mod) => {
    track(mod);
    loadRendererHook = undefined;
  };
}

/**
 * 開いている全ての mermaid コードブロックのプレビューを、現在の mermaid 設定で
 * 再描画する。
 *
 * Crepe の renderPreview はノードのテキスト/言語が変わったときにしか
 * 再実行されない（Crepe 内部の実装に強制再描画 API は無い）ため、
 * プレビュースタイル切り替え直後に mermaid.initialize を呼び直しても、
 * 既に表示中の SVG には反映されない。ここでは Crepe を経由せず、
 * ProseMirror のドキュメントを直接走査して mermaid コードブロックの
 * ノードビュー DOM を見つけ、innerHTML を直接差し替える。
 * code_block はリーフノード (contentDOM を持たない) のため、ProseMirror は
 * この DOM 内の変更を無視し、doc の編集として誤検出されることはない。
 *
 * mermaid.render は内部で一時的な DOM 要素を使って計測するため、複数の
 * render を並行に呼び出すと稀に競合して失敗する（文書内に mermaid
 * ブロックが複数あるときに Webview が不安定になる原因になっていた）。
 * そのため対象を先に列挙してから、1つずつ await して直列に処理する。
 */
export async function refreshMermaidPreviews(
  withView: <T>(fn: (view: EditorView) => T) => T | undefined,
): Promise<void> {
  const mod = renderer;
  if (!mod) {
    return;
  }

  const targets = withView(collectMermaidPreviews) ?? [];
  for (const { source, previewEl } of targets) {
    try {
      previewEl.innerHTML = await mod.renderMermaidToSvg(source);
    } catch (error: unknown) {
      previewEl.innerHTML = mod.renderMermaidError(error);
    }
  }
}

function collectMermaidPreviews(view: EditorView): { source: string; previewEl: HTMLElement }[] {
  const targets: { source: string; previewEl: HTMLElement }[] = [];
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== "code_block") {
      return;
    }
    const language = (node.attrs.language as string | undefined)?.trim().toLowerCase();
    if (language !== MERMAID_LANGUAGE) {
      return;
    }
    const source = node.textContent.trim();
    if (!source) {
      return;
    }
    const dom = view.nodeDOM(pos) as HTMLElement | null;
    const previewEl = dom?.querySelector<HTMLElement>(PREVIEW_SELECTOR);
    if (previewEl) {
      targets.push({ source, previewEl });
    }
  });
  return targets;
}

/**
 * mermaid ブロックのツールバー（.tools .tools-button-group、Milkdown 標準の
 * Copy/Edit ボタン等が並ぶ箇所。他の言語のコードブロックでも同じ箱を使う共通 UI）に、
 * mermaid 専用のボタンを追加/削除する:
 *  - 「Open」… 図を別タブ（プレビューパネル）で開く。VSCode 本体の Chat 上の mermaid 図に
 *    付く「Open Diagram in Editor」ボタンに相当する
 *  - 「Copy image」… レンダリング結果を PNG 画像としてクリップボードへコピーする
 *
 * ボタンはアイコンだけで表示し、名前はツールチップで示す。並び順と見た目は
 * styles/code-block-tools.css で他のコードブロックと揃えている。
 *
 * .tools-button-group 自体は @milkdown/components のライブラリ内蔵 Vue
 * コンポーネントが描画するため直接は改変できないが、汎用セレクタ
 * (.tools-button-group button) でスタイルされているため、素の <button> を
 * 追記するだけで既存ツールと見た目が揃う。Copy/Edit より先に目に入るよう、
 * ボタングループの先頭に [Open][Copy image] の順で挿入する。
 *
 * mermaid 構文エラーで .preview に <svg> が無い間はボタンを出さない
 * （クリックしても対象が無いため）。
 */
export function syncMermaidToolbarButtons(
  block: HTMLElement,
  language: string,
  withView: <T>(fn: (view: EditorView) => T) => T | undefined,
  onOpenInEditor: (source: string) => void,
): void {
  const buttonGroup = block.querySelector<HTMLElement>(".tools .tools-button-group");
  const existingCopy = buttonGroup?.querySelector<HTMLButtonElement>(".copy-mermaid-image-button");
  const existingOpen = buttonGroup?.querySelector<HTMLButtonElement>(".open-mermaid-in-editor-button");

  const hasSvgPreview = !!block.querySelector(`${PREVIEW_SELECTOR} svg`);
  if (language !== MERMAID_LANGUAGE || !hasSvgPreview) {
    existingCopy?.remove();
    existingOpen?.remove();
    return;
  }
  if (!buttonGroup) {
    return;
  }

  if (!existingCopy) {
    const button = createToolbarButton("copy-mermaid-image-button", t("Copy as image"), copyImageIcon);
    button.addEventListener("click", () => {
      void copyMermaidImage(block, button, withView);
    });
    buttonGroup.insertBefore(button, buttonGroup.firstChild);
  }

  if (!existingOpen) {
    const button = createToolbarButton("open-mermaid-in-editor-button", t("Open diagram in new tab"), openInEditorIcon);
    button.addEventListener("click", () => {
      // クリック時点の最新のソースを ProseMirror のドキュメントから取り直す。
      const source = withView((view) => findMermaidSourceForDom(view, block));
      if (source) {
        onOpenInEditor(source);
      }
    });
    buttonGroup.insertBefore(button, buttonGroup.firstChild);
  }
}

/**
 * mermaid 図の右クリックで、VSCode の webview/context メニューに
 * 「図を別タブで開く」「図のソースをコピー」を出すための繋ぎ込み（package.json 参照）。
 *
 * VSCode は Webview の contextmenu イベントを window のバブリング段階で受け取り、
 * 右クリック位置の祖先要素の `data-vscode-context` を読んでメニューの when 句と
 * コマンド引数に使う。ここでは root のキャプチャ段階（VSCode より先）で、右クリックされた
 * プレビューにその時点の最新ソースを書き込む。入力のたびに全ブロックの属性を
 * 更新し続けるより安く、常に最新のソースが渡る。
 */
export function enableMermaidContextMenu(
  root: HTMLElement,
  withView: <T>(fn: (view: EditorView) => T) => T | undefined,
): void {
  root.addEventListener(
    "contextmenu",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const previewEl = target?.closest<HTMLElement>(PREVIEW_SELECTOR);
      const block = previewEl?.closest<HTMLElement>(".milkdown-code-block");
      if (!previewEl || !block) {
        return;
      }
      const source = previewEl.querySelector("svg")
        ? withView((view) => findMermaidSourceForDom(view, block))
        : undefined;
      if (source) {
        previewEl.dataset.vscodeContext = JSON.stringify({ webviewSection: MERMAID_LANGUAGE, mermaidSource: source });
      } else {
        delete previewEl.dataset.vscodeContext;
      }
    },
    true,
  );
}

function createToolbarButton(className: string, title: string, icon: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  setTooltip(button, title);
  button.innerHTML = buttonContent(icon);
  return button;
}

/**
 * 画像コピーボタンのクリックハンドラ。
 *
 * 画面に表示中の SVG（htmlLabels: true、<foreignObject> を含む）はそのまま
 * canvas でラスタライズできない（mermaidRenderer.ts の buildMermaidInitOptions
 * のコメント参照）。そのためクリック時点の最新の mermaid ソースを
 * ProseMirror のドキュメントから取得し直し、renderMermaidForCopy で
 * <foreignObject> を含まない SVG に再レンダリングしてからコピーする。
 */
async function copyMermaidImage(
  block: HTMLElement,
  button: HTMLButtonElement,
  withView: <T>(fn: (view: EditorView) => T) => T | undefined,
): Promise<void> {
  const source = withView((view) => findMermaidSourceForDom(view, block));
  if (!source) {
    return;
  }

  button.disabled = true;
  try {
    const mod = await loadRenderer();
    const theme = document.body.dataset.mermaidCopyTheme ?? "";
    const { svg, width, height, background } = await mod.renderMermaidForCopy(
      source,
      isMermaidCopyTheme(theme) ? theme : DEFAULT_MERMAID_COPY_THEME,
    );
    await mod.copySvgAsPngToClipboard(svg, width, height, background);
    showCopyFeedback(button, "Image copied");
  } catch (error) {
    console.error("Failed to copy mermaid diagram as image", error);
    showCopyFeedback(button, "Failed to copy image", false);
  } finally {
    button.disabled = false;
  }
}

/** block（コードブロックのノードビュー DOM）に対応する mermaid ソースを ProseMirror のドキュメントから探す。 */
function findMermaidSourceForDom(view: EditorView, block: HTMLElement): string | undefined {
  let found: string | undefined;
  view.state.doc.descendants((node, pos) => {
    if (found !== undefined || node.type.name !== "code_block") {
      return;
    }
    const language = (node.attrs.language as string | undefined)?.trim().toLowerCase();
    if (language !== MERMAID_LANGUAGE || view.nodeDOM(pos) !== block) {
      return;
    }
    const source = node.textContent.trim();
    if (source) {
      found = source;
    }
  });
  return found;
}

/** アイコンからボタンの中身の HTML を組み立てる。 */
function buttonContent(icon: string): string {
  return `<span class="milkdown-icon">${icon}</span>`;
}
