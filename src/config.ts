import * as path from "path";
import * as vscode from "vscode";
import {
  DEFAULT_EXPORT_COLOR_MODE,
  DEFAULT_MERMAID_COLOR_MODE,
  DEFAULT_MERMAID_COPY_THEME,
  DEFAULT_MERMAID_LAYOUT,
  DEFAULT_MERMAID_LOOK,
  DEFAULT_PREVIEW_STYLE,
  isExportColorMode,
  isMermaidColorMode,
  isMermaidCopyTheme,
  isMermaidLayout,
  isMermaidLook,
  isPreviewStyle,
  type ColorMode,
  type ExportColorMode,
  type MermaidColorMode,
  type MermaidCopyTheme,
  type MermaidLayout,
  type MermaidLook,
  type PreviewStyle,
  type PreviewStyleState,
} from "./previewStyles";

/**
 * `mitamama.*` 設定への読み書きを1か所に集める。
 *
 * セクション名・キー名・既定値の文字列リテラルがコードのあちこちに散ると、
 * package.json の `contributes.configuration` との齟齬に気付けない。
 * 設定に触るのは必ずこのモジュール経由にする。
 */
export const CONFIG_SECTION = "mitamama";

const PREVIEW_STYLE_KEY = "previewStyle";
const MERMAID_LOOK_KEY = "mermaidLook";
const MERMAID_LAYOUT_KEY = "mermaidLayout";
const MERMAID_COLOR_MODE_KEY = "mermaidColorMode";
const MERMAID_COPY_THEME_KEY = "mermaidCopyTheme";
const IMAGE_FOLDER_KEY = "imageFolder";
const DEFAULT_IMAGE_FOLDER = "img";
const PDF_BROWSER_PATH_KEY = "pdf.browserPath";
const PDF_PAGE_SIZE_KEY = "pdf.pageSize";
const HTML_COLOR_MODE_KEY = "html.colorMode";
const PDF_COLOR_MODE_KEY = "pdf.colorMode";
const DEFAULT_PDF_PAGE_SIZE = "A4";

/** 設定変更イベントがこのモジュールの扱う設定（Webview の表示状態）に関係するかどうか。 */
export function affectsPreviewStyle(event: vscode.ConfigurationChangeEvent): boolean {
  return (
    event.affectsConfiguration(`${CONFIG_SECTION}.${PREVIEW_STYLE_KEY}`) ||
    event.affectsConfiguration(`${CONFIG_SECTION}.${MERMAID_LOOK_KEY}`) ||
    event.affectsConfiguration(`${CONFIG_SECTION}.${MERMAID_LAYOUT_KEY}`) ||
    event.affectsConfiguration(`${CONFIG_SECTION}.${MERMAID_COLOR_MODE_KEY}`) ||
    event.affectsConfiguration(`${CONFIG_SECTION}.${MERMAID_COPY_THEME_KEY}`)
  );
}

/** 現在の設定値とアクティブなカラーテーマから、Webview に渡すプレビュー状態を算出する。 */
export function getPreviewStyleState(): PreviewStyleState {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const rawStyle = config.get<string>(PREVIEW_STYLE_KEY, DEFAULT_PREVIEW_STYLE);
  const rawLook = config.get<string>(MERMAID_LOOK_KEY, DEFAULT_MERMAID_LOOK);
  const rawLayout = config.get<string>(MERMAID_LAYOUT_KEY, DEFAULT_MERMAID_LAYOUT);
  const rawColorMode = config.get<string>(MERMAID_COLOR_MODE_KEY, DEFAULT_MERMAID_COLOR_MODE);
  const rawCopyTheme = config.get<string>(MERMAID_COPY_THEME_KEY, DEFAULT_MERMAID_COPY_THEME);
  return {
    style: isPreviewStyle(rawStyle) ? rawStyle : DEFAULT_PREVIEW_STYLE,
    colorMode: currentColorMode(),
    mermaidLook: isMermaidLook(rawLook) ? rawLook : DEFAULT_MERMAID_LOOK,
    mermaidLayout: isMermaidLayout(rawLayout) ? rawLayout : DEFAULT_MERMAID_LAYOUT,
    mermaidColorMode: isMermaidColorMode(rawColorMode) ? rawColorMode : DEFAULT_MERMAID_COLOR_MODE,
    mermaidCopyTheme: isMermaidCopyTheme(rawCopyTheme) ? rawCopyTheme : DEFAULT_MERMAID_COPY_THEME,
  };
}

export async function updatePreviewStyle(style: PreviewStyle): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(PREVIEW_STYLE_KEY, style, vscode.ConfigurationTarget.Global);
}

export async function updateMermaidLook(look: MermaidLook): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(MERMAID_LOOK_KEY, look, vscode.ConfigurationTarget.Global);
}

export async function updateMermaidLayout(layout: MermaidLayout): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(MERMAID_LAYOUT_KEY, layout, vscode.ConfigurationTarget.Global);
}

export async function updateMermaidColorMode(mode: MermaidColorMode): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(MERMAID_COLOR_MODE_KEY, mode, vscode.ConfigurationTarget.Global);
}

export async function updateMermaidCopyTheme(theme: MermaidCopyTheme): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(MERMAID_COPY_THEME_KEY, theme, vscode.ConfigurationTarget.Global);
}

/** 画像の保存先フォルダ（Markdown ファイルからの相対パス）。 */
export function getImageFolder(scope: vscode.Uri): string {
  return vscode.workspace
    .getConfiguration(CONFIG_SECTION, scope)
    .get<string>(IMAGE_FOLDER_KEY, DEFAULT_IMAGE_FOLDER);
}

export async function updateImageFolder(folder: string): Promise<void> {
  await vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .update(IMAGE_FOLDER_KEY, folder, vscode.ConfigurationTarget.Global);
}

/**
 * 「画像の保存先フォルダ...」の入力ボックスから呼ばれる。
 * 区切りを `/` に寄せ、末尾の余分な区切りを落とす。
 */
export function normalizeImageFolder(value: string): string {
  return value.trim().replace(/\\+/g, "/").replace(/\/+$/, "");
}

/** 画像保存先フォルダの入力ボックスに対する検証。相対パス以外は弾く。 */
export function validateImageFolderInput(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return vscode.l10n.t("Enter a folder.");
  }
  if (path.isAbsolute(trimmed)) {
    return vscode.l10n.t("Enter a path relative to the Markdown file.");
  }
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((segment) => segment === "..")) {
    return vscode.l10n.t("Paths containing '..' are not allowed.");
  }
  return undefined;
}

/** PDF の用紙サイズ。値はそのまま CSS の `@page { size }` に使える名前にしてある。 */
export const PDF_PAGE_SIZES = ["A4", "Letter"] as const;
export type PdfPageSize = (typeof PDF_PAGE_SIZES)[number];

/** PDF の書き出しに使う設定。 */
export function getPdfSettings(): { browserPath: string; pageSize: PdfPageSize } {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const pageSize = config.get<string>(PDF_PAGE_SIZE_KEY, DEFAULT_PDF_PAGE_SIZE);
  return {
    browserPath: config.get<string>(PDF_BROWSER_PATH_KEY, "").trim(),
    pageSize: (PDF_PAGE_SIZES as readonly string[]).includes(pageSize)
      ? (pageSize as PdfPageSize)
      : DEFAULT_PDF_PAGE_SIZE,
  };
}

/** HTML / PDF に書き出すときの配色（mitamama.html.colorMode / mitamama.pdf.colorMode）。 */
export function getExportColorMode(format: "html" | "pdf"): ExportColorMode {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<string>(format === "pdf" ? PDF_COLOR_MODE_KEY : HTML_COLOR_MODE_KEY, DEFAULT_EXPORT_COLOR_MODE);
  return isExportColorMode(value) ? value : DEFAULT_EXPORT_COLOR_MODE;
}

/** 設定画面で PDF のブラウザの設定を開く（ブラウザが見つからなかったとき）。 */
export function openPdfBrowserSetting(): Thenable<unknown> {
  return vscode.commands.executeCommand(
    "workbench.action.openSettings",
    `${CONFIG_SECTION}.${PDF_BROWSER_PATH_KEY}`,
  );
}

function currentColorMode(): ColorMode {
  const kind = vscode.window.activeColorTheme.kind;
  return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight
    ? "light"
    : "dark";
}
