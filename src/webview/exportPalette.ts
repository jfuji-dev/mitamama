import type { ExportColorMode } from "../previewStyles";

/**
 * HTML / PDF を "light" / "dark" の配色で書き出すときに使う、VSCode のテーマ色（--vscode-*）の値。
 *
 * Webview の配色は VSCode が `<html>` の style に注入する --vscode-* 変数で決まる
 * （theme.css が --crepe-color-* へ割り当てている）。ここの値でその変数を上書きすれば、
 * 編集中のテーマに関係なく決まった配色で書き出せる。値は VSCode 1.148 の既定テーマ
 * 「Default Light Modern」「Default Dark Modern」で、実際に Webview に注入された値を
 * 取り出したもの（rgba() は mermaid が解釈できる #rrggbbaa に直してある）。
 * 画面をライト / ダークテーマで見たときと同じ配色になる。
 *
 * 載せているのは、書き出した本文の見た目に効くものだけ:
 *  - theme.css / styles/*.css と、VSCode が Webview に入れる既定スタイルが使う色
 *  - mermaid の配色（mermaidRenderer.ts の THEME_VARIABLE_SOURCES / CHART_COLOR_SOURCES）が使う色
 * メニューや差分表示など、書き出しで取り除く UI の色は載せない。
 * フォント（--vscode-font-family など）は配色ではないので、画面のものをそのまま使う。
 */
export type ExportPalette = Readonly<Record<`--vscode-${string}`, string>>;

const LIGHT: ExportPalette = {
  "--vscode-editor-background": "#ffffff",
  "--vscode-editor-foreground": "#3b3b3b",
  "--vscode-foreground": "#3b3b3b",
  "--vscode-descriptionForeground": "#3b3b3b",
  "--vscode-errorForeground": "#f85149",
  "--vscode-focusBorder": "#005fb8",
  "--vscode-textLink-foreground": "#005fb8",
  "--vscode-textLink-activeForeground": "#005fb8",
  "--vscode-textPreformat-foreground": "#3b3b3b",
  "--vscode-textPreformat-background": "#0000001f",
  "--vscode-textBlockQuote-background": "#f8f8f8",
  "--vscode-textBlockQuote-border": "#e5e5e5",
  "--vscode-textCodeBlock-background": "#f8f8f8",
  "--vscode-textSeparator-foreground": "#21262d",
  "--vscode-editorWidget-background": "#f8f8f8",
  "--vscode-editorWidget-foreground": "#3b3b3b",
  "--vscode-editorWidget-border": "#3b3b3b33",
  "--vscode-editorHoverWidget-background": "#f8f8f8",
  "--vscode-editorHoverWidget-foreground": "#3b3b3b",
  "--vscode-editorHoverWidget-border": "#3b3b3b33",
  "--vscode-editor-inactiveSelectionBackground": "#e5ebf1",
  "--vscode-editor-selectionBackground": "#add6ff",
  "--vscode-editorCursor-foreground": "#000000",
  "--vscode-list-hoverBackground": "#f2f2f2",
  "--vscode-panel-border": "#e5e5e5",
  "--vscode-widget-border": "#e5e5e5",
  "--vscode-input-background": "#ffffff",
  "--vscode-input-foreground": "#3b3b3b",
  "--vscode-input-border": "#cecece",
  "--vscode-inputValidation-errorBackground": "#f2dede",
  "--vscode-editorError-foreground": "#e51400",
  "--vscode-chart-line": "#236b8e",
  "--vscode-charts-foreground": "#3b3b3b",
  "--vscode-charts-lines": "#3b3b3b80",
  "--vscode-charts-blue": "#0063d3",
  "--vscode-charts-green": "#388a34",
  "--vscode-charts-orange": "#d18616",
  "--vscode-charts-red": "#e51400",
  "--vscode-charts-purple": "#652d90",
  "--vscode-charts-yellow": "#bf8803",
};

const DARK: ExportPalette = {
  "--vscode-editor-background": "#1f1f1f",
  "--vscode-editor-foreground": "#cccccc",
  "--vscode-foreground": "#cccccc",
  "--vscode-descriptionForeground": "#9d9d9d",
  "--vscode-errorForeground": "#f85149",
  "--vscode-focusBorder": "#0078d4",
  "--vscode-textLink-foreground": "#4daafc",
  "--vscode-textLink-activeForeground": "#4daafc",
  "--vscode-textPreformat-foreground": "#d0d0d0",
  "--vscode-textPreformat-background": "#3c3c3c",
  "--vscode-textBlockQuote-background": "#2b2b2b",
  "--vscode-textBlockQuote-border": "#616161",
  "--vscode-textCodeBlock-background": "#2b2b2b",
  "--vscode-textSeparator-foreground": "#21262d",
  "--vscode-editorWidget-background": "#202020",
  "--vscode-editorWidget-foreground": "#cccccc",
  "--vscode-editorWidget-border": "#cccccc33",
  "--vscode-editorHoverWidget-background": "#202020",
  "--vscode-editorHoverWidget-foreground": "#cccccc",
  "--vscode-editorHoverWidget-border": "#cccccc33",
  "--vscode-editor-inactiveSelectionBackground": "#3a3d41",
  "--vscode-editor-selectionBackground": "#264f78",
  "--vscode-editorCursor-foreground": "#aeafad",
  "--vscode-list-hoverBackground": "#2a2d2e",
  "--vscode-panel-border": "#2b2b2b",
  "--vscode-widget-border": "#313131",
  "--vscode-input-background": "#313131",
  "--vscode-input-foreground": "#cccccc",
  "--vscode-input-border": "#3c3c3c",
  "--vscode-inputValidation-errorBackground": "#5a1d1d",
  "--vscode-editorError-foreground": "#f14c4c",
  "--vscode-chart-line": "#236b8e",
  "--vscode-charts-foreground": "#cccccc",
  "--vscode-charts-lines": "#cccccc80",
  "--vscode-charts-blue": "#59a4f9",
  "--vscode-charts-green": "#89d185",
  "--vscode-charts-orange": "#d18616",
  "--vscode-charts-red": "#f14c4c",
  "--vscode-charts-purple": "#b180d7",
  "--vscode-charts-yellow": "#cca700",
};

/** 配色の決まった書き出し（"editor" 以外）の値。"editor" は画面のままなので undefined。 */
export function exportPalette(mode: ExportColorMode): ExportPalette | undefined {
  return mode === "light" ? LIGHT : mode === "dark" ? DARK : undefined;
}

/**
 * `<html>` の style 属性（VSCode が注入した --vscode-* の宣言の並び）のうち、配色表にある変数を
 * 表の値に置き換える。表にあって style に無い変数は足す。フォントなど表に無いものはそのまま。
 */
export function applyPaletteToStyle(style: string, palette: ExportPalette): string {
  const declarations = new Map<string, string>();
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) {
      continue;
    }
    const name = part.slice(0, colon).trim();
    if (name) {
      declarations.set(name, part.slice(colon + 1).trim());
    }
  }
  for (const [name, value] of Object.entries(palette)) {
    declarations.set(name, value);
  }
  return Array.from(declarations, ([name, value]) => `${name}: ${value};`).join(" ");
}

/** VSCode がテーマの種類を示すために body に付けるクラス。 */
const THEME_KIND_CLASSES = ["vscode-light", "vscode-dark", "vscode-high-contrast", "vscode-high-contrast-light"];

/**
 * `<body>` の属性を、書き出す配色の明暗に合わせる。
 *  - class / data-vscode-theme-kind: VSCode のテーマ種別（mermaid の明暗判定や既定スタイルが見る）
 *  - data-color-mode: GitHub スタイルのライト / ダーク切り替え（styles/github.css）
 *  - data-mermaid-color-mode: 図も本文と同じ配色で描き直すので、画面用に固定した図の背景（theme.css）を外す
 */
export function applyColorModeToBody(
  attributes: Record<string, string>,
  mode: "light" | "dark",
): Record<string, string> {
  const classes = (attributes.class ?? "")
    .split(/\s+/)
    .filter((name) => name && !THEME_KIND_CLASSES.includes(name));
  return {
    ...attributes,
    class: [...classes, `vscode-${mode}`].join(" "),
    "data-vscode-theme-kind": `vscode-${mode}`,
    "data-color-mode": mode,
    "data-mermaid-color-mode": "editor",
  };
}
