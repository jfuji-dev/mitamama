import { t } from "./l10n";
import { exportPalette } from "./exportPalette";
import { sanitizeSvg } from "./sanitizeSvg";
import mermaid from "mermaid";
import {
  DEFAULT_MERMAID_COLOR_MODE,
  DEFAULT_MERMAID_COPY_THEME,
  DEFAULT_MERMAID_LAYOUT,
  DEFAULT_MERMAID_LOOK,
  type MermaidColorMode,
  type MermaidCopyTheme,
  type MermaidLayout,
  type MermaidLook,
} from "../previewStyles";

/**
 * mermaid.initialize に渡す設定一式。look/layout は呼び出し側（メニュー/設定）
 * から選べる。htmlLabels だけは呼び出し側で切り替えられるようにしてある
 * （通常のプレビューは true、画像コピー専用の再描画は false。
 * renderMermaidForCopy 参照）。
 *
 * flowchart/sequence/gantt/pie 等のレイアウト値は一切指定しない（「加工をしない」
 * 方針。look/layout は例外で、既定値は VSCode 本家と同じ見た目になる値にしてある）。
 * 配色（theme/themeVariables）は、既定では VSCode のカラーテーマに追従させ、設定で
 * ライト / ダークに固定できる（resolveMermaidTheme 参照）。
 *
 * securityLevel: "strict" は既定値だが明示しておく。Markdown は他人が
 * 書いたファイルを開くこともあり得るため、ラベルへの HTML 埋め込みや
 * click ディレクティブでの JS 実行（loose/antiscript で許可される）は
 * 許さない。
 */
function buildMermaidInitOptions(
  look: MermaidLook,
  layout: MermaidLayout,
  colorMode: MermaidColorMode,
  htmlLabels: boolean,
) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    // 構文エラー時に mermaid 自身のエラー図（爆弾アイコンの「Syntax error in text」）を
    // 描かせない。既定（false）のままだと、render() はパースに失敗したときに
    // 計測用の一時要素（#d<id>）を document.body に残したまま reject する。
    // render の ID は毎回変わるので残った要素は掃除されず、構文エラーのたびに
    // 文書の末尾へ積み上がり、書きかけの 1 文字目で画面が下端へ飛んで
    // 入力が続けられなくなっていた（#8）。true にすると mermaid が一時要素を
    // 片付けてから reject する。エラーはプレビュー欄に renderMermaidError で出す。
    suppressErrorRendering: true,
    // "editor" の配色は VSCode のカラーテーマから都度算出する（ダークテーマで図が見にくくならないように）。
    ...resolveMermaidTheme(colorMode),
    // 見た目（look）・レイアウトエンジン（layout）はメニュー/設定で選べる
    // ようにしてある（menu.ts の "mermaid の見た目" セクション参照）。
    //
    // look の既定値は mermaid 自体の既定値（実機で確認済み）と同じ
    // "classic" にしてあるため、設定を変えない限り見た目は変わらない。
    //
    // layout の既定値は "dagre" にしてある。VSCode 純正がバンドルしている
    // mermaid は layout の既定値が "dagre"（エッジを曲線でルーティングする）
    // だが、この拡張機能が依存している npm 版の mermaid（package.json 上は
    // 同じ "^12.0.0" 表記）は既定値が "elk"（エッジを直角・直線でルーティング
    // する）になっており、実機で両者を並べてレンダリングすると見た目が大きく
    // 異なることを確認した。「加工をしない」方針の趣旨は VSCode 本家と見た目を
    // 揃えることなので、既定値は "dagre" にして VSCode 本家の見た目を保ちつつ、
    // 好みで "elk" に切り替えられるようにしてある。
    look,
    layout,
    // htmlLabels: ラベルを <foreignObject> 内の HTML として描画するか
    // （true、mermaid の既定値かつ VSCode 純正の Markdown プレビューが使う値）、
    // <text>/<tspan> による SVG テキストとして描画するか（false）。
    //
    // true にすると、描画される SVG に <foreignObject> が含まれる。
    // Chromium は SVG に <foreignObject> が含まれているだけで（実際に外部
    // リソース参照が無くても）canvas.drawImage() 経由で描いた canvas を
    // "tainted" 扱いにし、toBlob()/toDataURL() が SecurityError で失敗する。
    // 「画像としてコピー」（copySvgAsPngToClipboard）はまさにこの経路を使うため、
    // 通常のプレビュー用 render とは別に、コピー時だけ一時的に htmlLabels: false
    // で再描画したものをラスタライズする（features/mermaid.ts の
    // copyMermaidImage、renderMermaidForCopy 参照）。
    // flowchart.htmlLabels は非推奨で、subgraph（cluster）のタイトルなど
    // 一部の描画経路はそちらを見ずグローバルな htmlLabels だけを参照するため、
    // flowchart 配下ではなくここ（トップレベル）で指定する必要がある。
    htmlLabels,
  };
}

/**
 * コピー用画像の配色と背景色。"editor" は画面の図の配色（mermaidColorMode）のまま、それ以外は VSCode の
 * テーマに依存しない mermaid 組み込みのテーマを使う。
 */
function resolveCopyAppearance(copyTheme: MermaidCopyTheme) {
  switch (copyTheme) {
    case "light":
      return { overrides: { theme: "default" as const, themeVariables: {} }, background: "#ffffff" };
    case "dark":
      return { overrides: { theme: "dark" as const, themeVariables: {} }, background: "#1f1f1f" };
    case "editor":
      return {
        overrides: {},
        background:
          exportPalette(currentColorMode)?.["--vscode-editor-background"] ??
          resolveCssColor(["--vscode-editor-background"]) ??
          "#ffffff",
      };
  }
}

/** 直近に configureMermaidLook へ渡された look/layout/colorMode。renderMermaidForCopy が一時的な再初期化に使う。 */
let currentLook: MermaidLook = (document.body.dataset.mermaidLook as MermaidLook | undefined) ?? DEFAULT_MERMAID_LOOK;
let currentLayout: MermaidLayout =
  (document.body.dataset.mermaidLayout as MermaidLayout | undefined) ?? DEFAULT_MERMAID_LAYOUT;
let currentColorMode: MermaidColorMode =
  (document.body.dataset.mermaidColorMode as MermaidColorMode | undefined) ?? DEFAULT_MERMAID_COLOR_MODE;

/**
 * mermaid 図の見た目（look）・レイアウトエンジン（layout）・配色（colorMode）の切り替えに合わせて
 * mermaid の描画設定を更新する。
 *
 * 注意: mermaid.initialize は以降の render() 呼び出しにのみ効き、既に
 * 描画済みのプレビュー（SVG）を自動では再描画しない。呼び出し側
 * （features/mermaid.ts の refreshMermaidPreviews）が、この呼び出しの直後に
 * 既存のプレビューを再描画する処理を合わせて行う。
 */
export function configureMermaidLook(look: MermaidLook, layout: MermaidLayout, colorMode: MermaidColorMode): void {
  currentLook = look;
  currentLayout = layout;
  currentColorMode = colorMode;
  mermaid.initialize(buildMermaidInitOptions(look, layout, colorMode, true));
}

/**
 * VSCode 本体の mermaid-markdown-features 拡張（Markdown プレビュー / Chat の mermaid 図）の
 * 既定テーマ "vscode" と同じ配色を作る。mermaid の "base" テーマに、Webview に注入される
 * VSCode のテーマ色（--vscode-* の CSS 変数）から導いた themeVariables を渡す方式で、
 * ライト/ダーク/ハイコントラストのどのテーマでも地の配色に馴染む。
 * 変数と参照する CSS 変数（フォールバック順）の対応は本家と同じにしてある。
 *
 * mermaid は themeVariables の色を自前でパースする（CSS の var() や色名は解釈できない）ため、
 * 一旦ダミー要素の color に当ててブラウザに解決させ、#rrggbb(aa) 形式に変換してから渡す。
 *
 * colorMode が "light" / "dark" のときは、画面の --vscode-* の代わりに配色表（exportPalette.ts）から
 * 色を引く。HTML / PDF をその配色で書き出したときの図と同じ色になる。
 */
function resolveMermaidTheme(colorMode: MermaidColorMode): {
  theme: "base";
  themeVariables: Record<string, string | boolean>;
} {
  const palette = exportPalette(colorMode);
  return {
    theme: "base",
    themeVariables: palette ? themeVariablesFromPalette(palette, colorMode === "dark") : buildVscodeThemeVariables(),
  };
}

/** 本家と同じく、Webview の body に VSCode が付けるクラスでダークテーマかどうかを判定する。 */
function isVscodeDarkTheme(): boolean {
  const classes = document.body.classList;
  return (
    classes.contains("vscode-dark") ||
    (classes.contains("vscode-high-contrast") && !classes.contains("vscode-high-contrast-light"))
  );
}

const THEME_VARIABLE_SOURCES: readonly (readonly [string, ...string[]])[] = [
  ["background", "--vscode-editor-background"],
  ["textColor", "--vscode-charts-foreground", "--vscode-editor-foreground", "--vscode-foreground"],
  ["lineColor", "--vscode-chart-line", "--vscode-charts-lines", "--vscode-editor-foreground", "--vscode-foreground"],
  ["primaryColor", "--vscode-editorWidget-background"],
  ["primaryTextColor", "--vscode-charts-foreground", "--vscode-editor-foreground", "--vscode-foreground"],
  ["primaryBorderColor", "--vscode-chart-line", "--vscode-editorWidget-border", "--vscode-focusBorder"],
  ["mainBkg", "--vscode-editorWidget-background"],
  ["nodeBorder", "--vscode-chart-line", "--vscode-editorWidget-border", "--vscode-focusBorder"],
  ["secondaryColor", "--vscode-input-background", "--vscode-editorWidget-background"],
  ["secondaryTextColor", "--vscode-input-foreground", "--vscode-foreground"],
  ["secondaryBorderColor", "--vscode-input-border", "--vscode-editorWidget-border"],
  ["tertiaryColor", "--vscode-textBlockQuote-background", "--vscode-input-background"],
  ["tertiaryTextColor", "--vscode-foreground"],
  ["tertiaryBorderColor", "--vscode-textBlockQuote-border", "--vscode-editorWidget-border"],
  ["clusterBkg", "--vscode-textBlockQuote-background", "--vscode-input-background"],
  ["clusterBorder", "--vscode-textBlockQuote-border", "--vscode-editorWidget-border"],
  ["noteBkgColor", "--vscode-textBlockQuote-background", "--vscode-editorWidget-background"],
  ["noteTextColor", "--vscode-foreground"],
  ["noteBorderColor", "--vscode-textBlockQuote-border", "--vscode-editorWidget-border"],
  ["errorBkgColor", "--vscode-inputValidation-errorBackground", "--vscode-editorError-background"],
  ["errorTextColor", "--vscode-editorError-foreground", "--vscode-foreground"],
  ["titleColor", "--vscode-charts-foreground", "--vscode-editor-foreground", "--vscode-foreground"],
  ["edgeLabelBackground", "--vscode-editor-background"],
];

/** pie の各切片・cScale（journey/timeline 等の色系列）に使うチャート色。 */
const CHART_COLOR_SOURCES = [
  "--vscode-charts-blue",
  "--vscode-charts-green",
  "--vscode-charts-orange",
  "--vscode-charts-red",
  "--vscode-charts-purple",
  "--vscode-charts-yellow",
];

/**
 * mermaid の themeVariables を作る。
 *
 * @param resolveColor CSS 変数名の候補（フォールバック順）から色を返す。既定は画面の --vscode-* を読む。
 *   HTML / PDF を決まった配色で書き出すときは、配色表（exportPalette.ts）から引く関数を渡す。
 * @param darkMode 暗い配色かどうか。既定は画面の VSCode のテーマから判定する。
 */
function buildVscodeThemeVariables(
  resolveColor: (sources: readonly string[]) => string | undefined = resolveCssColor,
  darkMode: boolean = isVscodeDarkTheme(),
): Record<string, string | boolean> {
  const variables: Record<string, string | boolean> = { darkMode };
  const assign = (name: string, ...sources: string[]) => {
    const color = resolveColor(sources);
    if (color) {
      variables[name] = color;
    }
  };
  for (const [name, ...sources] of THEME_VARIABLE_SOURCES) {
    assign(name, ...sources);
  }
  CHART_COLOR_SOURCES.forEach((source, i) => {
    assign(`pie${i + 1}`, source);
    assign(`cScale${i}`, source);
  });
  const fontFamily = readCssVariable("--vscode-font-family");
  if (fontFamily) {
    variables.fontFamily = fontFamily;
  }
  const fontSize = readCssVariable("--vscode-font-size");
  if (fontSize) {
    variables.fontSize = fontSize;
  }
  return variables;
}

function readCssVariable(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** 定義されている最初の CSS 変数を、mermaid が解釈できる #rrggbb(aa) 形式に解決する。 */
function resolveCssColor(sources: readonly string[]): string | undefined {
  for (const source of sources) {
    if (!readCssVariable(source)) {
      continue;
    }
    const probe = document.createElement("span");
    probe.style.display = "none";
    probe.style.color = `var(${source})`;
    document.body.appendChild(probe);
    try {
      const hex = rgbToHex(getComputedStyle(probe).color);
      if (hex) {
        return hex;
      }
    } finally {
      probe.remove();
    }
  }
  return undefined;
}

function rgbToHex(color: string): string | undefined {
  const match = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (!match) {
    return undefined;
  }
  const toHex = (value: number) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0");
  const [r, g, b] = [match[1]!, match[2]!, match[3]!].map((v) => Number.parseInt(v, 10));
  const alpha = match[4] === undefined ? 255 : Math.round(Number.parseFloat(match[4]) * 255);
  return `#${toHex(r!)}${toHex(g!)}${toHex(b!)}${alpha < 255 ? toHex(alpha) : ""}`;
}

/**
 * VSCode のカラーテーマが切り替わったときに呼ばれるリスナーを登録する。
 *
 * テーマ変更は拡張機能ホストからの setPreviewStyle メッセージでも届くが、Webview 側の
 * CSS 変数（html の style）・body のクラスの更新と順序が保証されないため、本家同様に
 * DOM の変化を監視して、配色が実際に変わったときだけ mermaid を再初期化してから通知する。
 * リスナー側は既存のプレビューを再描画すること。
 */
export function onMermaidThemeChange(listener: () => void): void {
  themeChangeListeners.add(listener);
  if (themeObserver) {
    return;
  }
  let fingerprint = JSON.stringify(buildVscodeThemeVariables());
  themeObserver = new MutationObserver(() => {
    const next = JSON.stringify(buildVscodeThemeVariables());
    if (next === fingerprint) {
      return;
    }
    fingerprint = next;
    configureMermaidLook(currentLook, currentLayout, currentColorMode);
    for (const notify of themeChangeListeners) {
      notify();
    }
  });
  themeObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ["class", "data-vscode-theme-id", "data-vscode-theme-kind"],
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
}

const themeChangeListeners = new Set<() => void>();
let themeObserver: MutationObserver | undefined;

// テーマ変数の定数定義より後で呼ぶ（モジュール評価順の都合）。
configureMermaidLook(currentLook, currentLayout, currentColorMode);

/**
 * SVG のルート要素へ、実寸の width/height(px) を明示的に設定する。
 *
 * mermaid.render は既定で `width="100%"` + `style="max-width: ###px"`（###は
 * 図の実寸）を付ける。renderMermaidForCopy はこの SVG を DOM に接続しない
 * <img> でラスタライズするため（copySvgAsPngToClipboard 参照）、% 指定では
 * サイズが解決できず、実寸を明示的な px 値で持たせる必要がある。
 *
 * 別タブのプレビューパネル（mermaidPreview/main.ts）も、パン・ズームの基準寸法を
 * パネル幅に左右されない実寸に固定するため、DOM に挿入した <svg> へ直接これを使う。
 */
export function applyExplicitSvgSize(root: Element): { width: number; height: number } | undefined {
  const size = intrinsicSvgSize(root);
  if (!size) {
    return undefined;
  }
  root.setAttribute("width", String(size.width));
  root.setAttribute("height", String(size.height));
  root.removeAttribute("style");
  return size;
}

/** 画像コピー用: SVG 文字列に実寸の width/height(px) を明示的に持たせる。 */
function sizeSvgForRaster(svg: string): { svg: string; width: number; height: number } | undefined {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  if (root.nodeName !== "svg") {
    return undefined;
  }
  const size = applyExplicitSvgSize(root);
  if (!size) {
    return undefined;
  }
  return { svg: new XMLSerializer().serializeToString(root), ...size };
}

/** SVG のルート要素から、拡大縮小の基準となる実寸（viewBox 優先）を読み取る。 */
function intrinsicSvgSize(root: Element): { width: number; height: number } | undefined {
  const viewBox = root.getAttribute("viewBox");
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2]! > 0 && parts[3]! > 0) {
      return { width: parts[2]!, height: parts[3]! };
    }
  }
  const width = Number.parseFloat(root.getAttribute("width") ?? "");
  const height = Number.parseFloat(root.getAttribute("height") ?? "");
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { width, height };
  }
  return undefined;
}

let renderCount = 0;

/** コピーする画像の、図の周りの余白（px）。 */
const COPY_PADDING = 16;

/**
 * mermaid.render の呼び出しを直列化するキュー。
 *
 * mermaid.render は内部で一時的な DOM 要素を作って計測するため、複数の
 * render を並行に呼び出すと稀に競合して失敗する（Webview がクラッシュ/
 * 不安定になる原因になっていた）。文書内に複数の mermaid ブロックがあると
 * Crepe が各ブロックの renderPreview をほぼ同時に呼ぶうえ、プレビュー
 * スタイル切替時の一括再描画（features/mermaid.ts の refreshMermaidPreviews）でも
 * 同時に何度も呼ばれうるため、呼び出し元によらずここで直列化する。
 */
let renderQueue: Promise<void> = Promise.resolve();

/** Mermaid 記法の文字列を SVG 文字列にレンダリングする。構文が不正なら reject する。 */
export function renderMermaidToSvg(source: string): Promise<string> {
  const result = renderQueue.then(async () => {
    const { svg } = await mermaid.render(`mermaid-preview-${++renderCount}`, source);
    return sanitizeSvg(svg);
  });
  // このレンダリングが失敗しても、キュー自体は後続の呼び出しのために生き続ける必要がある。
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * HTML / PDF の書き出し用の mermaid の配色。画面と同じ「VSCode テーマ方式」（base テーマ +
 * --vscode-* 由来の themeVariables）で、色だけを配色表（exportPalette.ts）から引く。
 * 本文の配色も同じ表で上書きするので、図と本文の色が揃う。
 */
export function themeVariablesFromPalette(
  palette: Readonly<Record<string, string>>,
  darkMode: boolean,
): Record<string, string | boolean> {
  const fromPalette = (sources: readonly string[]) =>
    sources.map((source) => palette[source]).find((value) => value !== undefined);
  return buildVscodeThemeVariables(fromPalette, darkMode);
}

/**
 * HTML / PDF の書き出し専用: 配色だけを差し替えて描画する（themeVariablesFromPalette で作ったもの）。
 * 通常のプレビューと同じく htmlLabels: true なので、レイアウトは画面と同じになる。
 * mermaid.initialize はグローバル設定なので、renderMermaidForCopy と同じく
 * renderQueue に乗せて直列化し、終わったら画面用の設定に戻す。
 */
export function renderMermaidWithThemeVariables(
  source: string,
  themeVariables: Record<string, string | boolean>,
): Promise<string> {
  const result = renderQueue.then(async () => {
    mermaid.initialize({
      ...buildMermaidInitOptions(currentLook, currentLayout, currentColorMode, true),
      theme: "base",
      themeVariables,
    });
    try {
      const { svg } = await mermaid.render(`mermaid-export-${++renderCount}`, source);
      return sanitizeSvg(svg);
    } finally {
      mermaid.initialize(buildMermaidInitOptions(currentLook, currentLayout, currentColorMode, true));
    }
  });
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * 「画像としてコピー」専用: 同じ mermaid ソースを、一時的に htmlLabels: false と
 * コピー用の配色（copyTheme）へ切り替えて再レンダリングする。
 *
 * 通常のプレビュー（htmlLabels: true）が生成する SVG は <foreignObject> を含み、
 * Chromium 上で canvas.drawImage() 経由のラスタライズが SecurityError で
 * 失敗する（buildMermaidInitOptions のコメント参照）。そのためコピー時だけは
 * <foreignObject> を含まない SVG が必要になる。
 *
 * mermaid.initialize はグローバル設定を書き換えるため、renderQueue に乗せて
 * 他の render() 呼び出しと直列化し、実行後は必ず htmlLabels: true へ戻す
 * （通常のプレビュー用 render に影響しないようにするため）。
 *
 * 注意: この再レンダリングは通常のプレビューとは別のレイアウト計算になるため、
 * コピーされる画像はノード配置や全体サイズが画面表示と厳密には一致しない
 * （ラベルの折り返し方式が異なることによる）。
 */
export function renderMermaidForCopy(
  source: string,
  copyTheme: MermaidCopyTheme = DEFAULT_MERMAID_COPY_THEME,
): Promise<{ svg: string; width: number; height: number; background: string }> {
  const result = renderQueue.then(async () => {
    const { overrides, background } = resolveCopyAppearance(copyTheme);
    mermaid.initialize({ ...buildMermaidInitOptions(currentLook, currentLayout, currentColorMode, false), ...overrides });
    try {
      const { svg } = await mermaid.render(`mermaid-copy-${++renderCount}`, source);
      const sized = sizeSvgForRaster(sanitizeSvg(svg));
      if (!sized) {
        throw new Error(t("Could not get the size of the SVG."));
      }
      return { ...sized, background };
    } finally {
      mermaid.initialize(buildMermaidInitOptions(currentLook, currentLayout, currentColorMode, true));
    }
  });
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * レンダリング済みの mermaid SVG 文字列をラスタライズしてクリップボードへ PNG 画像
 * としてコピーする。svg は明示的な width/height(px) を持つ文字列であること
 * （renderMermaidForCopy が返すもの）を前提にする。background で塗りつぶした上に、
 * 余白を付けて図を描く。
 *
 * devicePixelRatio を考慮したスケールで canvas に描画するのは、Retina 環境で
 * コピー結果がぼやけるのを避けるため。
 */
export async function copySvgAsPngToClipboard(
  svg: string,
  width: number,
  height: number,
  background: string,
): Promise<void> {
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));

  try {
    const image = new Image();
    image.src = svgUrl;
    await image.decode();

    const scale = Math.max(2, window.devicePixelRatio || 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((width + COPY_PADDING * 2) * scale);
    canvas.height = Math.round((height + COPY_PADDING * 2) * scale);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas context is not available");
    }
    ctx.scale(scale, scale);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width + COPY_PADDING * 2, height + COPY_PADDING * 2);
    ctx.drawImage(image, COPY_PADDING, COPY_PADDING, width, height);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Failed to encode canvas as PNG"));
        }
      }, "image/png");
    });

    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/** mermaid.render が reject したときにプレビュー欄へ出すエラー表示。 */
export function renderMermaidError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `<div class="mermaid-preview-error">${escapeHtml(message)}</div>`;
}

/**
 * mermaid.render の完了を待つ間、プレビュー欄へ出すローディング表示。
 *
 * mermaidRenderer 自体の動的 import や renderQueue（直列化）待ちの間は
 * 何も描画されないままだと、直前の内容（前回のエラー表示や、別ブロックの
 * 描画結果）が一瞬そのまま残って見えることがある。呼び出し側
 * （features/mermaid.ts の renderMermaidPreview）が render 開始前に必ずこれを
 * 表示することで、エラーに見える一瞬の残留表示を防ぐ。
 */
export function renderMermaidLoading(): string {
  return `<div class="mermaid-preview-loading">${t("Loading…")}</div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
