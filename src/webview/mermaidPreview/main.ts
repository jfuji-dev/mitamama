import { t } from "../l10n";
import type { ToMermaidPreview } from "../../messages";
import { panModeIcon, resetPanZoomIcon, zoomInIcon, zoomOutIcon } from "../icons";
import {
  applyExplicitSvgSize,
  configureMermaidLook,
  onMermaidThemeChange,
  renderMermaidError,
  renderMermaidToSvg,
} from "../mermaidRenderer";
import { getWebviewState, onHostMessage, updateWebviewState } from "../vscodeApi";
import "./mermaidPreview.css";
import { PanZoom, type PanZoomState } from "./panZoom";

/**
 * mermaid 図を別タブで開いたプレビューパネル（src/mermaidPreviewPanel.ts）の
 * Webview エントリポイント。
 *
 * mermaid の描画（サニタイズ・直列化・look/layout 設定）は WYSIWYG エディタと
 * 同じ ../mermaidRenderer をそのまま使い、見た目を揃える。こちらは図を見るためだけの
 * 画面なので、mermaid は遅延読み込みせず静的に import する（チャンクは esbuild の
 * splitting で WYSIWYG エディタ側と共有される）。
 */

const source = document.querySelector("pre.mermaid-source")?.textContent ?? "";
const app = document.getElementById("app");
if (!app) {
  throw new Error("#app not found (out of sync with the HTML from mermaidPreviewPanel.ts)");
}

// 復元（WebviewPanelSerializer）に必要なソースを、Webview の永続状態に残しておく。
updateWebviewState({ mermaidSource: source });

const viewport = document.createElement("div");
viewport.className = "mermaid-preview-viewport";
const content = document.createElement("div");
content.className = "mermaid-preview-content";
const errorEl = document.createElement("div");
errorEl.className = "mermaid-preview-error-container";
errorEl.hidden = true;
viewport.append(content);

const controls = document.createElement("div");
controls.className = "mermaid-preview-controls";
const panModeButton = createControlButton(panModeIcon, t("Toggle pan mode"));
panModeButton.setAttribute("aria-pressed", "false");
const zoomOutButton = createControlButton(zoomOutIcon, t("Zoom out"));
const zoomInButton = createControlButton(zoomInIcon, t("Zoom in"));
const resetButton = createControlButton(resetPanZoomIcon, t("Reset pan and zoom"));
controls.append(panModeButton, zoomOutButton, zoomInButton, resetButton);

app.append(controls, viewport, errorEl);

const panZoom = new PanZoom(viewport, content, {
  storage: {
    load: () => getWebviewState().panZoom as PanZoomState | undefined,
    save: (state) => updateWebviewState({ panZoom: state }),
  },
});

panModeButton.addEventListener("click", () => {
  const enabled = panZoom.togglePanMode();
  panModeButton.classList.toggle("is-active", enabled);
  panModeButton.setAttribute("aria-pressed", String(enabled));
});
zoomOutButton.addEventListener("click", () => panZoom.zoomOut());
zoomInButton.addEventListener("click", () => panZoom.zoomIn());
resetButton.addEventListener("click", () => panZoom.reset());

let initialized = false;

/** 図を描画し直す。初回はパン・ズーム状態の復元/フィットも行う。 */
async function render(): Promise<void> {
  try {
    content.innerHTML = await renderMermaidToSvg(source);
    const svg = content.querySelector("svg");
    if (svg) {
      applyExplicitSvgSize(svg);
    }
    setErrorState(undefined);
  } catch (error: unknown) {
    setErrorState(error);
    return;
  }

  if (initialized) {
    panZoom.contentChanged();
  } else {
    initialized = true;
    panZoom.initialize();
  }
}

/**
 * 構文エラー時は図とコントロールを隠してエラーを表示する。context メニューの
 * 「パンとズームをリセット」も `mermaidError` で出さないようにする（package.json 参照）。
 */
function setErrorState(error: unknown): void {
  const hasError = error !== undefined;
  errorEl.innerHTML = hasError ? renderMermaidError(error) : "";
  errorEl.hidden = !hasError;
  viewport.hidden = hasError;
  controls.hidden = hasError;

  const context = JSON.parse(document.body.dataset.vscodeContext ?? "{}") as Record<string, unknown>;
  if (hasError) {
    context.mermaidError = true;
  } else {
    delete context.mermaidError;
  }
  document.body.dataset.vscodeContext = JSON.stringify(context);
}

function createControlButton(icon: string, label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

onHostMessage<ToMermaidPreview>((message) => {
  switch (message.type) {
    case "setPreviewStyle":
      document.body.dataset.previewStyle = message.style;
      document.body.dataset.colorMode = message.colorMode;
      document.body.dataset.mermaidLook = message.mermaidLook;
      document.body.dataset.mermaidLayout = message.mermaidLayout;
      document.body.dataset.mermaidColorMode = message.mermaidColorMode;
      configureMermaidLook(message.mermaidLook, message.mermaidLayout, message.mermaidColorMode);
      void render();
      return;

    case "resetPanZoom":
      panZoom.reset();
      return;
  }
});

// mermaid 図の配色は（既定では）VSCode のカラーテーマ由来なので、テーマ変更時に描き直す。
onMermaidThemeChange(() => void render());

void render();
