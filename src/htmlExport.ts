import * as path from "path";
import * as vscode from "vscode";
import type { ExportFormat, ExportSnapshot } from "./messages";

/**
 * Webview から受け取った描画済みの本文（ExportSnapshot）を、外部ファイルに頼らない
 * 1 枚の HTML にして保存する。
 *
 * - スタイルシートは全部 `<style>` に埋め込む（フォントは esbuild が dataurl にしてある）。
 * - ローカルの画像は data URL に埋め込む。保存先が .md と別のフォルダでも表示が崩れない。
 * - スクリプトは含めない。mermaid や数式は描画済みの SVG / HTML のまま入っている。
 *
 * PDF も同じ HTML から作る（src/pdfExport.ts）。印刷時は styles/print.css が効く。
 */

/**
 * 書き出し先を選ばせる。既定は .md と同じフォルダの同じ名前。キャンセルされたら undefined。
 */
export async function chooseExportTarget(
  documentUri: vscode.Uri,
  format: ExportFormat,
): Promise<vscode.Uri | undefined> {
  // 差分タブの元の版（git: など）でも、保存先の既定は同じパスの実ファイルの隣にする。
  const fileUri = documentUri.with({ scheme: "file", query: "", fragment: "" });
  return vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(fileUri, "..", `${documentBaseName(documentUri)}.${format}`),
    filters: format === "html" ? { HTML: ["html"] } : { PDF: ["pdf"] },
  });
}

/**
 * スナップショットから、外部ファイルに頼らない 1 枚の HTML を組み立てる。
 *
 * @param resolveStyleSheet Webview が中身を読めなかったスタイルシートの href から、
 *   その中身を返す。拡張の外のものなど、読めないときは undefined。
 * @param extraCss 末尾に足す CSS（PDF の用紙サイズなど）。
 */
export async function renderExportHtml(options: {
  documentUri: vscode.Uri;
  snapshot: ExportSnapshot;
  resolveStyleSheet: (href: string) => Promise<string | undefined>;
  extraCss?: string;
}): Promise<string> {
  const { documentUri, snapshot, resolveStyleSheet } = options;
  const css: string[] = [];
  for (const sheet of snapshot.styleSheets) {
    const text = "css" in sheet ? sheet.css : await resolveStyleSheet(sheet.href);
    if (text !== undefined) {
      css.push(text);
    }
  }
  if (options.extraCss) {
    css.push(options.extraCss);
  }
  const docDir = vscode.Uri.joinPath(documentUri, "..");
  const bodyHtml = await inlineLocalImages(snapshot.bodyHtml, (src) => readLocalImage(docDir, src));
  return buildExportHtml({
    title: documentBaseName(documentUri),
    lang: vscode.env.language || "en",
    css,
    htmlStyle: snapshot.htmlStyle,
    bodyAttributes: snapshot.bodyAttributes,
    bodyHtml,
  });
}

/** 文書のファイル名から拡張子（.md / .markdown）を除いたもの。書き出し先の名前と HTML の title に使う。 */
function documentBaseName(documentUri: vscode.Uri): string {
  return path.posix.basename(documentUri.path).replace(/\.(md|markdown)$/i, "");
}

/**
 * 書き出した HTML を画面で見るときにだけ要る調整。印刷時は styles/print.css が効く。
 *
 * 編集画面の本文は、末尾をクリックして書き足せるよう下に 40vh の余白を持つ（theme.css）。
 * 読むだけの HTML では要らないので、上と同じくらいの余白に戻す。
 */
const EXPORT_CSS = `
#app .milkdown .ProseMirror { padding-bottom: 48px; min-height: 0; }
html, body, #app { height: auto; }
`;

/**
 * 書き出した HTML の CSP。mermaid も数式も描画済みなのでスクリプトは要らない。
 * 本文に紛れ込んだものがあっても、ブラウザで開いたときや PDF に印刷するときに実行させない。
 */
const EXPORT_CSP = "script-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'";

export function buildExportHtml(options: {
  title: string;
  lang: string;
  css: string[];
  htmlStyle: string;
  bodyAttributes: Record<string, string>;
  bodyHtml: string;
}): string {
  const bodyAttributes = Object.entries(options.bodyAttributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("");
  // `</style>` が中に現れると style 要素がそこで閉じてしまうので崩しておく。
  const styles = [...options.css, EXPORT_CSS]
    .map((css) => `<style>\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="${escapeAttribute(options.lang)}" style="${escapeAttribute(options.htmlStyle)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="generator" content="Mitamama">
<title>${escapeText(options.title)}</title>
${styles}
</head>
<body${bodyAttributes}>
<div id="app">${options.bodyHtml}</div>
</body>
</html>
`;
}

/**
 * `<img src="...">` のうちローカルのものを data URL に置き換える。
 * `read` が undefined を返した画像（見つからない・画像でない・リモート等）はそのまま残す。
 *
 * bodyHtml はブラウザが直列化した HTML なので、属性値は必ず二重引用符で囲まれ、
 * `&` や `"` は実体参照になっている。それを前提に正規表現で拾う。
 */
export async function inlineLocalImages(
  html: string,
  read: (src: string) => Promise<string | undefined>,
): Promise<string> {
  const pattern = /(<img\b[^>]*?\ssrc=")([^"]*)(")/gi;
  const sources = new Set<string>();
  for (const match of html.matchAll(pattern)) {
    sources.add(match[2]);
  }
  const replacements = new Map<string, string>();
  for (const raw of sources) {
    const dataUrl = await read(unescapeAttribute(raw));
    if (dataUrl !== undefined) {
      replacements.set(raw, dataUrl);
    }
  }
  return html.replace(pattern, (whole, before: string, raw: string, after: string) => {
    const dataUrl = replacements.get(raw);
    return dataUrl === undefined ? whole : `${before}${dataUrl}${after}`;
  });
}

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
};

/**
 * Markdown に書かれた画像のパス（.md からの相対パス）を読み、data URL にする。
 * URL スキーム付き（http: / data: など）や絶対パス、画像以外の拡張子は扱わない。
 */
export async function readLocalImage(docDir: vscode.Uri, src: string): Promise<string | undefined> {
  if (src === "" || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("/") || src.startsWith("#")) {
    return undefined;
  }
  let relative: string;
  try {
    relative = decodeURIComponent(src.replace(/[?#].*$/, ""));
  } catch {
    return undefined;
  }
  const mime = IMAGE_MIME_TYPES[path.posix.extname(relative).toLowerCase()];
  if (!mime) {
    return undefined;
  }
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(docDir, relative));
    return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return undefined;
  }
}

/**
 * Webview の href（`webview.asWebviewUri` で変換された URL）が拡張の dist/ 配下を
 * 指していれば、そのファイルの中身を返す。
 */
export async function readExtensionStyleSheet(
  href: string,
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
): Promise<string | undefined> {
  const distUri = vscode.Uri.joinPath(extensionUri, "dist");
  // sheet.href はブラウザが正規化した URL（ホスト名の %2B が + に戻る等）なので、
  // 拡張側の文字列も同じ規則（WHATWG URL）で正規化してから比べる。
  let normalizedHref: string;
  let prefix: string;
  try {
    normalizedHref = new URL(href).href;
    prefix = `${new URL(webview.asWebviewUri(distUri).toString()).href.replace(/\/$/, "")}/`;
  } catch {
    return undefined;
  }
  if (!normalizedHref.startsWith(prefix)) {
    return undefined;
  }
  const relative = decodeURIComponent(normalizedHref.slice(prefix.length).replace(/[?#].*$/, ""));
  if (!relative.endsWith(".css") || relative.split("/").includes("..")) {
    return undefined;
  }
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(distUri, relative));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}
