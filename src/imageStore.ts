import * as path from "path";
import * as vscode from "vscode";
import { getImageFolder } from "./config";

/**
 * Webview からアップロードされた画像を、Markdown ファイルと同じディレクトリ
 * 配下の設定可能なフォルダ（既定 `img`）に実ファイルとして保存する。
 *
 * 戻り値は Markdown 本文に書き込むための `docDir` からの相対パス。相対パス画像は
 * webviewHtml.ts が出す base href だけで表示解決できる（sample/demo.md の
 * `![サンプル画像](./img/sample.png)` と同じ仕組み）ため、保存後の表示のために
 * 追加の変換は不要。
 *
 * 失敗は例外で返す。Webview への応答（imageSaved / imageSaveError）への
 * 振り分けは呼び出し側（プロバイダ）の仕事。
 */
export async function saveUploadedImage(
  docDir: vscode.Uri,
  fileName: string,
  dataUrl: string,
): Promise<string> {
  const { mimeType, buffer } = decodeDataUrl(dataUrl);
  return writeImage(docDir, sanitizeFileName(fileName, mimeType), buffer);
}

/**
 * すでにあるファイルを本文から参照するためのパスを返す。
 *
 * Webview が読めるのは `imageRoot`（ワークスペースフォルダ。無ければ docDir）の中だけ
 * なので、その中の画像はコピーせずそのまま参照し、外の画像だけを保存先フォルダにコピーする。
 */
export async function linkExistingImage(
  docDir: vscode.Uri,
  imageRoot: vscode.Uri,
  imageUri: vscode.Uri,
): Promise<string> {
  if (isInside(imageRoot, imageUri)) {
    return toMarkdownPath(docDir, imageUri);
  }
  const buffer = await vscode.workspace.fs.readFile(imageUri);
  return writeImage(docDir, sanitizeFileName(path.posix.basename(imageUri.path), ""), buffer);
}

function isInside(root: vscode.Uri, uri: vscode.Uri): boolean {
  if (root.scheme !== uri.scheme || root.authority !== uri.authority) {
    return false;
  }
  const relative = path.relative(root.fsPath, uri.fsPath);
  // Windows で別ドライブのときは絶対パスが返る。
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** 画像を保存先フォルダに書き込み、本文に書くパスを返す。 */
async function writeImage(docDir: vscode.Uri, fileName: string, buffer: Uint8Array): Promise<string> {
  const folderUri = vscode.Uri.joinPath(docDir, getImageFolder(docDir));
  await vscode.workspace.fs.createDirectory(folderUri);

  const uniqueName = await resolveUniqueFileName(folderUri, fileName);
  const fileUri = vscode.Uri.joinPath(folderUri, uniqueName);
  await vscode.workspace.fs.writeFile(fileUri, buffer);

  return toMarkdownPath(docDir, fileUri);
}

/**
 * docDir からの相対パス。画像の src は URL として解決されるので、ファイル名にあると
 * 別の意味になる文字（`#` 以降は無視される等）と空白だけをエンコードする。
 * 日本語などは読みやすさのためそのまま残す。
 */
function toMarkdownPath(docDir: vscode.Uri, uri: vscode.Uri): string {
  return path
    .relative(docDir.fsPath, uri.fsPath)
    .split(path.sep)
    .join("/")
    .replace(/[%#?\s]/g, encodeURIComponent);
}

/** MIME タイプから拡張子を得るための最小限のマッピング。該当なしは "png" 扱い。 */
const MIME_TO_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
};

/** `data:<mime>;base64,<payload>` を MIME タイプと生バイト列に分解する。 */
function decodeDataUrl(dataUrl: string): { mimeType: string; buffer: Uint8Array } {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    throw new Error(vscode.l10n.t("The image data is not in a valid format."));
  }
  const [, mimeType, payload] = match;
  return { mimeType, buffer: Buffer.from(payload, "base64") };
}

/**
 * アップロードされたファイル名を、ファイルシステム上で安全な名前に変換する。
 *
 * 日本語などの Unicode 文字はそのまま残し、Windows/macOS/Linux 間で扱いに
 * 差が出る記号（パス区切り・制御文字）と空白だけを取り除く/置換する。
 * 拡張子が無い/判別できない場合は MIME タイプから補う。クリップボード貼り付けは
 * "image.png" のような空/汎用的な名前になりがちなので、名前が空になった場合は
 * タイムスタンプで代替する。
 */
function sanitizeFileName(rawFileName: string, mimeType: string): string {
  const base = path.basename(rawFileName || "");
  const ext = path.extname(base).replace(/^\./, "").toLowerCase();

  const name =
    base
      .slice(0, base.length - path.extname(base).length)
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
      .replace(/\s+/g, "-")
      .replace(/^[.\s-]+|[.\s-]+$/g, "") || `image-${Date.now()}`;

  return `${name}.${ext || MIME_TO_EXTENSION[mimeType] || "png"}`;
}

/** 同名ファイルが既に存在する場合、"-1"・"-2" ... を付けて衝突を避ける。 */
async function resolveUniqueFileName(folderUri: vscode.Uri, fileName: string): Promise<string> {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);

  let candidate = fileName;
  for (let suffix = 1; await fileExists(vscode.Uri.joinPath(folderUri, candidate)); suffix += 1) {
    candidate = `${base}-${suffix}${ext}`;
  }
  return candidate;
}

/** 指定した Uri にファイルが存在するかどうかを調べる。 */
async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
