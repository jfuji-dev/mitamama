/**
 * プレビュー配色スタイルの一覧。増やすときはここに1エントリ追加するだけでよい。
 * label は英語の原文で、表示時に webview/l10n.ts の t() で翻訳する（l10n/bundle.l10n.ja.json）。
 */
export const PREVIEW_STYLES = [
  { value: "default", label: "Default" },
  { value: "github", label: "GitHub" },
] as const;

export type PreviewStyle = (typeof PREVIEW_STYLES)[number]["value"];

/** VSCode の現在のカラーテーマから導いた明暗。GitHub スタイルの light/dark 切り替えに使う。 */
export type ColorMode = "light" | "dark";

/** 配色スタイル（設定値）・カラーモード（テーマ由来）・mermaid 図の見た目/レイアウト/配色/コピー時の配色の組。Webview の表示状態そのもの。 */
export interface PreviewStyleState {
  style: PreviewStyle;
  colorMode: ColorMode;
  mermaidLook: MermaidLook;
  mermaidLayout: MermaidLayout;
  mermaidColorMode: MermaidColorMode;
  mermaidCopyTheme: MermaidCopyTheme;
}

export const DEFAULT_PREVIEW_STYLE: PreviewStyle = "default";

export function isPreviewStyle(value: string): value is PreviewStyle {
  return PREVIEW_STYLES.some((s) => s.value === value);
}

/** mermaid の look（見た目）の一覧。PREVIEW_STYLES と同じパターン。 */
export const MERMAID_LOOKS = [
  { value: "classic", label: "Classic" },
  { value: "handDrawn", label: "Hand-drawn" },
  { value: "neo", label: "Neo" },
] as const;

export type MermaidLook = (typeof MERMAID_LOOKS)[number]["value"];

/** mermaid 自体の既定値（mermaid@^12 で実機確認済み）に合わせ、加工しない状態を既定にする。 */
export const DEFAULT_MERMAID_LOOK: MermaidLook = "classic";

export function isMermaidLook(value: string): value is MermaidLook {
  return MERMAID_LOOKS.some((l) => l.value === value);
}

/**
 * mermaid のレイアウトエンジンの一覧。PREVIEW_STYLES と同じパターン。
 *
 * "dagre" はエッジを曲線でルーティングする従来のレイアウトエンジン、"elk" は
 * 直角・直線でルーティングする代替エンジン。VSCode 純正の Markdown プレビュー
 * がバンドルしている mermaid は既定値が "dagre" だが、この拡張機能が依存する
 * npm 版 mermaid は既定値が "elk" になっており、見た目が大きく異なる
 * （mermaidRenderer.ts の buildMermaidInitOptions 参照）。
 */
export const MERMAID_LAYOUTS = [
  { value: "dagre", label: "Dagre (curved)" },
  { value: "elk", label: "ELK (right-angled)" },
] as const;

export type MermaidLayout = (typeof MERMAID_LAYOUTS)[number]["value"];

/** VSCode 純正の見た目に揃えるため、既定値は "dagre" にする。 */
export const DEFAULT_MERMAID_LAYOUT: MermaidLayout = "dagre";

export function isMermaidLayout(value: string): value is MermaidLayout {
  return MERMAID_LAYOUTS.some((l) => l.value === value);
}

/**
 * 画面に表示する mermaid 図の配色の一覧。PREVIEW_STYLES と同じパターン。
 * "editor" は VSCode のカラーテーマに追従し、"light" / "dark" はテーマに関係なく決まった配色
 * （webview/exportPalette.ts。HTML / PDF の書き出しと同じ表）で、図の背景も塗る。
 */
export const MERMAID_COLOR_MODES = [
  { value: "editor", label: "Same as editor" },
  { value: "light", label: "Light (white background)" },
  { value: "dark", label: "Dark (dark background)" },
] as const;

export type MermaidColorMode = (typeof MERMAID_COLOR_MODES)[number]["value"];

/** これまでと同じ、カラーテーマに追従する見た目を既定にする。 */
export const DEFAULT_MERMAID_COLOR_MODE: MermaidColorMode = "editor";

export function isMermaidColorMode(value: string): value is MermaidColorMode {
  return MERMAID_COLOR_MODES.some((m) => m.value === value);
}

/**
 * mermaid 図を画像としてコピーするときの配色の一覧。PREVIEW_STYLES と同じパターン。
 * 画面の配色とは独立していて、背景も塗る（貼り付け先の色に左右されないようにする）。
 */
export const MERMAID_COPY_THEMES = [
  { value: "light", label: "Light (white background)" },
  { value: "dark", label: "Dark (dark background)" },
  { value: "editor", label: "Same as editor" },
] as const;

export type MermaidCopyTheme = (typeof MERMAID_COPY_THEMES)[number]["value"];

/** ダークテーマで使っていても、貼り付け先で読める画像になるように "light" を既定にする。 */
export const DEFAULT_MERMAID_COPY_THEME: MermaidCopyTheme = "light";

export function isMermaidCopyTheme(value: string): value is MermaidCopyTheme {
  return MERMAID_COPY_THEMES.some((t) => t.value === value);
}

/**
 * HTML / PDF に書き出すときの配色。"editor" は画面と同じ（VSCode のカラーテーマのまま）、
 * "light" / "dark" は VSCode のテーマに関係なく決まった配色（webview/exportPalette.ts）にする。
 * 値の並びは MERMAID_COPY_THEMES に揃えてある。
 */
export const EXPORT_COLOR_MODES = ["light", "dark", "editor"] as const;

export type ExportColorMode = (typeof EXPORT_COLOR_MODES)[number];

/** ダークテーマで編集していても、印刷や配布に向いた見た目になるよう "light" を既定にする。 */
export const DEFAULT_EXPORT_COLOR_MODE: ExportColorMode = "light";

export function isExportColorMode(value: string): value is ExportColorMode {
  return (EXPORT_COLOR_MODES as readonly string[]).includes(value);
}
