import {
  DEFAULT_MERMAID_COLOR_MODE,
  DEFAULT_MERMAID_COPY_THEME,
  DEFAULT_MERMAID_LAYOUT,
  DEFAULT_MERMAID_LOOK,
  DEFAULT_PREVIEW_STYLE,
  type MermaidColorMode,
  type MermaidCopyTheme,
  type MermaidLayout,
  type MermaidLook,
  type PreviewStyle,
} from "../previewStyles";
import "./loadStyles";
import { forEachCodeBlock, labelCodeBlockTools, markPreviewOnlyCodeBlock, onCodeBlockDomChange } from "./codeBlockDom";
import { createMarkdownEditor } from "./editor";
import { enableCodeCopyFeedback } from "./features/copyFeedback";
import { createOverviewRuler, navigateDiff } from "./features/diffView";
import { createExportSnapshot } from "./features/exportSnapshot";
import { enableFootnoteNavigation } from "./features/footnote";
import { rejectImageUpload, resolveImageUpload } from "./features/imageUpload";
import { enableLinkInputShortcuts } from "./features/inputShortcuts";
import { enableLinkOpening } from "./features/links";
import {
  configureLoadedMermaidSettings,
  enableMermaidContextMenu,
  enableMermaidThemeTracking,
  refreshMermaidPreviews,
  syncMermaidToolbarButtons,
} from "./features/mermaid";
import { createPreviewMenu } from "./menu";
import { onHostMessage, postToHost } from "./vscodeApi";

/**
 * Webview のエントリポイント。
 *
 * ここでは部品を組み合わせるだけで、個々の振る舞いは持たない:
 *  - editor.ts             … Milkdown Crepe の生成
 *  - features/             … mermaid・脚注・画像といった機能ごとの実装
 *  - codeBlockDom.ts       … コードブロックの DOM 監視
 *  - diffDecorations.ts    … 差分表示モードのハイライト
 *  - menu.ts               … 右上の設定メニュー
 *  - vscodeApi.ts          … 拡張機能ホストとのメッセージ往復
 */

const root = document.getElementById("app");
if (!root) {
  throw new Error("#app not found (out of sync with the HTML from webviewHtml.ts)");
}

// 右上の設定メニュー。選択されたスタイルは拡張機能側の設定に保存してもらい
// (postMessage "setPreviewStyle")、実際の反映は拡張機能から返ってくる
// "setPreviewStyle" メッセージ経由で行う(状態の一元管理を拡張機能側に置く)。
const menu = createPreviewMenu({
  onSelectPreviewStyle: (style) => {
    postToHost({ type: "setPreviewStyle", style });
  },
  onSelectMermaidLook: (look) => {
    postToHost({ type: "setMermaidLook", look });
  },
  onSelectMermaidLayout: (layout) => {
    postToHost({ type: "setMermaidLayout", layout });
  },
  onSelectMermaidColorMode: (mode) => {
    postToHost({ type: "setMermaidColorMode", mode });
  },
  onSelectMermaidCopyTheme: (theme) => {
    postToHost({ type: "setMermaidCopyTheme", theme });
  },
  // 実際の入力ダイアログ（現在値の表示・検証・設定への書き込み）は拡張機能
  // ホスト側（wysiwygEditorProvider.ts の configureImageFolder）に任せる。
  // Webview の contenteditable な iframe には allow-modals が付与されておらず
  // window.prompt() が機能しないため、VSCode の showInputBox を使う。
  onConfigureImageFolder: () => {
    postToHost({ type: "configureImageFolder" });
  },
  // 保存先の選択と書き出しは拡張機能ホスト側が行い、描画済みの本文は
  // requestExportSnapshot で改めてこちらに取りに来る。
  onExport: (format) => {
    postToHost({ type: "export", format });
  },
});
document.body.appendChild(menu.element);
menu.setActiveStyle(
  (document.body.dataset.previewStyle as PreviewStyle | undefined) ?? DEFAULT_PREVIEW_STYLE,
);
menu.setActiveMermaidLook(
  (document.body.dataset.mermaidLook as MermaidLook | undefined) ?? DEFAULT_MERMAID_LOOK,
);
menu.setActiveMermaidLayout(
  (document.body.dataset.mermaidLayout as MermaidLayout | undefined) ?? DEFAULT_MERMAID_LAYOUT,
);
menu.setActiveMermaidColorMode(
  (document.body.dataset.mermaidColorMode as MermaidColorMode | undefined) ?? DEFAULT_MERMAID_COLOR_MODE,
);
menu.setActiveMermaidCopyTheme(
  (document.body.dataset.mermaidCopyTheme as MermaidCopyTheme | undefined) ?? DEFAULT_MERMAID_COPY_THEME,
);

// 差分表示モードの概要ルーラー。元の版が届くまでは表示しない（CSS の body[data-diff] 参照）。
const overviewRuler = createOverviewRuler(root);
document.body.appendChild(overviewRuler.element);

const editor = await createMarkdownEditor({
  root,
  onMarkdownChange: (markdown) => {
    postToHost({ type: "edit", text: markdown });
  },
  onDiffDecorationsChange: overviewRuler.update,
});

enableFootnoteNavigation(root);

// コードブロックの Copy ボタンに、コピーできたことを表示する。
enableCodeCopyFeedback(root);

// 本文のリンク（他の .md ファイル、外部 URL、文書内の見出し）を開く。
enableLinkOpening((href) => {
  postToHost({ type: "openLink", href });
});

// リンクの URL 入力欄でコピー・貼り付けなどのショートカットを使えるようにする。
enableLinkInputShortcuts(root);

// mermaid 図の右クリックメニュー（図を別タブで開く / ソースをコピー）。
enableMermaidContextMenu(root, editor.withView);

// mermaid 図の配色は VSCode のカラーテーマ由来なので、テーマ変更時に描き直す。
enableMermaidThemeTracking(editor.withView);

// コードブロックの見た目（プレビュー専用化と mermaid の Open / 画像コピーボタン）は
// DOM の変化に追従させる。言語ピッカーでの切り替えにも即座に反応する。
onCodeBlockDomChange(root, () => {
  forEachCodeBlock(root, (block, language) => {
    markPreviewOnlyCodeBlock(block, language);
    labelCodeBlockTools(block);
    syncMermaidToolbarButtons(block, language, editor.withView, (source) => {
      postToHost({ type: "openMermaidInEditor", source });
    });
  });
});

onHostMessage((message) => {
  switch (message.type) {
    case "setText":
      editor.setMarkdown(message.text);
      return;

    case "setPreviewStyle":
      document.body.dataset.previewStyle = message.style;
      document.body.dataset.colorMode = message.colorMode;
      document.body.dataset.mermaidLook = message.mermaidLook;
      document.body.dataset.mermaidLayout = message.mermaidLayout;
      document.body.dataset.mermaidColorMode = message.mermaidColorMode;
      document.body.dataset.mermaidCopyTheme = message.mermaidCopyTheme;
      menu.setActiveStyle(message.style);
      menu.setActiveMermaidLook(message.mermaidLook);
      menu.setActiveMermaidLayout(message.mermaidLayout);
      menu.setActiveMermaidColorMode(message.mermaidColorMode);
      menu.setActiveMermaidCopyTheme(message.mermaidCopyTheme);
      configureLoadedMermaidSettings(message);
      void refreshMermaidPreviews(editor.withView);
      return;

    case "setDiffBase": {
      const firstTime = document.body.dataset.diff === undefined;
      document.body.dataset.diff = "";
      editor.setDiffBase(message.text);
      // VSCode の差分エディタと同じく、開いた直後は最初の変更箇所を見せる。
      if (firstTime) {
        requestAnimationFrame(() => navigateDiff(root, "first"));
      }
      return;
    }

    case "setReadonly":
      editor.setReadonly(message.readonly);
      return;

    case "navigateDiff":
      navigateDiff(root, message.direction);
      return;

    case "imageSaved":
      resolveImageUpload(message.requestId, message.path);
      return;

    case "imageSaveError":
      rejectImageUpload(message.requestId, message.message);
      return;

    case "requestExportSnapshot": {
      const { requestId } = message;
      void createExportSnapshot({
        root,
        withView: editor.withView,
        renderPreview: editor.getCodePreviewRenderer(),
        codeLanguages: editor.getCodeLanguages(),
        colorMode: message.colorMode,
        printWidth: message.printWidth,
      }).then(
        (snapshot) => postToHost({ type: "exportSnapshot", requestId, snapshot }),
        (error: unknown) =>
          postToHost({
            type: "exportSnapshotError",
            requestId,
            message: error instanceof Error ? error.message : String(error),
          }),
      );
      return;
    }
  }
});

// Cmd/Ctrl+S は Milkdown 側で飲み込まれることがあるので明示的に保存へ回す
window.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "s") {
    event.preventDefault();
    postToHost({ type: "save" });
  }
});

postToHost({ type: "ready" });
