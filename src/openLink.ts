import * as vscode from "vscode";

/** 外部のアプリで開いてよいスキーム。`command:` などは文書内のリンクからは実行させない。 */
const EXTERNAL_SCHEMES = new Set(["http", "https", "mailto"]);

const MARKDOWN_PATH = /\.(md|markdown)$/i;

/**
 * 本文中のリンクを開く。
 *
 * 相対パスは文書のあるフォルダから、`/` で始まるパスはワークスペースのルートから解決する。
 * Markdown ファイルは WYSIWYG エディタのまま開き、それ以外は VSCode の既定の方法で開く。
 * 別ファイルの見出し指定（`other.md#見出し`）はファイルを開くところまで。
 *
 * @param options.markdownViewType Markdown ファイルを開くカスタムエディタ。
 */
export async function openLink(
  href: string,
  documentUri: vscode.Uri,
  options: { markdownViewType: string },
): Promise<void> {
  // 2 文字以上にするのは、Windows のドライブ文字（`C:`）をスキームと見なさないため。
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(href)?.[1].toLowerCase();
  if (scheme) {
    if (EXTERNAL_SCHEMES.has(scheme)) {
      await vscode.env.openExternal(vscode.Uri.parse(href));
    } else {
      void vscode.window.showWarningMessage(vscode.l10n.t("Cannot open this link: {0}", href));
    }
    return;
  }

  const linkPath = safeDecode(href.replace(/[?#].*$/, ""));
  if (!linkPath) {
    return;
  }
  // 差分タブの `git:` などの版からでも、手元のファイルを開く。
  const fileUri = documentUri.scheme === "git" ? vscode.Uri.file(documentUri.fsPath) : documentUri;
  const root = linkPath.startsWith("/") ? vscode.workspace.getWorkspaceFolder(fileUri)?.uri : undefined;
  const target = vscode.Uri.joinPath(root ?? vscode.Uri.joinPath(fileUri, ".."), linkPath);

  try {
    await vscode.workspace.fs.stat(target);
  } catch {
    void vscode.window.showWarningMessage(vscode.l10n.t("Link target not found: {0}", linkPath));
    return;
  }
  if (MARKDOWN_PATH.test(target.path)) {
    await vscode.commands.executeCommand("vscode.openWith", target, options.markdownViewType);
  } else {
    await vscode.commands.executeCommand("vscode.open", target);
  }
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
