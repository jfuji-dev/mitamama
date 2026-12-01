import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { pathToFileURL } from "url";
import * as vscode from "vscode";
import type { PdfPageSize } from "./config";

/**
 * 書き出し用の HTML（src/htmlExport.ts）を、PC に入っている Chromium 系ブラウザ
 * （Edge / Chrome / Chromium）のヘッドレスモードで PDF に印刷する。
 *
 * Chromium を同梱すると拡張が 100MB を超えるので、既にあるブラウザを使う。
 * Windows には Edge が必ず入っている。HTML は描画済みで JavaScript が要らないので、
 * puppeteer は使わず、ブラウザのコマンドライン（--print-to-pdf）だけで足りる。
 * 印刷時のレイアウトは Webview と同じ styles/print.css が決める。
 */

/** 各 OS でブラウザが入っている場所の候補。見つかった最初のものを使う（Edge を Chrome より優先）。 */
export function browserCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === "win32") {
    const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter(
      (root): root is string => !!root,
    );
    return [
      ...roots.map((root) => path.win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
      ...roots.map((root) => path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe")),
    ];
  }
  if (platform === "darwin") {
    const apps = ["Microsoft Edge", "Google Chrome", "Chromium"].map(
      (name) => `${name}.app/Contents/MacOS/${name}`,
    );
    return [
      ...apps.map((app) => path.posix.join("/Applications", app)),
      ...(env.HOME ? apps.map((app) => path.posix.join(env.HOME!, "Applications", app)) : []),
    ];
  }
  // Linux などは PATH 上のコマンドを探す。
  const names = [
    "microsoft-edge",
    "microsoft-edge-stable",
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ];
  const dirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return names.flatMap((name) => dirs.map((dir) => path.posix.join(dir, name)));
}

/**
 * PDF の印刷に使うブラウザを決める。設定（mitamama.pdf.browserPath）があればそれだけを見る。
 * 見つからなければ undefined。
 */
export function findBrowser(
  configuredPath: string,
  options: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    exists?: (file: string) => boolean;
  } = {},
): string | undefined {
  const exists = options.exists ?? ((file: string) => fs.existsSync(file));
  if (configuredPath) {
    return exists(configuredPath) ? configuredPath : undefined;
  }
  return browserCandidates(options.platform ?? process.platform, options.env ?? process.env).find(exists);
}

/** PDF のときだけ HTML に足す CSS。用紙サイズは print.css の @page（余白）に足し込む形にする。 */
export function pdfPageCss(pageSize: PdfPageSize): string {
  return `@page { size: ${pageSize}; }`;
}

/** 用紙の幅（mm）。 */
const PAGE_WIDTH_MM: Record<PdfPageSize, number> = {
  A4: 210,
  Letter: 215.9,
};

/** 左右それぞれの余白（mm）。webview/styles/print.css の `@page { margin: 1.5cm; }` と揃える。 */
const PAGE_MARGIN_MM = 15;

/**
 * 印刷したときの本文の幅（CSS px）。紙面からはみ出すブロック数式を縮める倍率の計算に使う
 * （webview/features/exportSnapshot.ts）。A4 で約 680px、Letter で約 703px。
 */
export function printableWidthPx(pageSize: PdfPageSize): number {
  const mm = PAGE_WIDTH_MM[pageSize] - PAGE_MARGIN_MM * 2;
  return Math.floor((mm * 96) / 25.4);
}

/** ブラウザに渡す引数。 */
export function browserArgs(options: { htmlPath: string; pdfPath: string; profileDir: string }): string[] {
  return [
    "--headless",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    // 普段使っているブラウザのプロファイルや起動中のプロセスに干渉しないよう、使い捨てのプロファイルで起動する
    `--user-data-dir=${options.profileDir}`,
    // スクリプトは HTML 側の CSP（htmlExport.ts の EXPORT_CSP）で止めている。
    // --blink-settings=scriptEnabled=false は使えない（Edge 158 で PDF を作らずに終了する）
    // ブラウザが付ける日付・URL のヘッダーとフッターを付けない
    "--no-pdf-header-footer",
    // 見出しを PDF のしおり（目次）にする（対応していない古いブラウザでは無視される）
    "--generate-pdf-document-outline",
    `--print-to-pdf=${options.pdfPath}`,
    pathToFileURL(options.htmlPath).href,
  ];
}

/** ブラウザを起動して終了を待つ。差し替えられるのはテストのため。 */
export type RunBrowser = (file: string, args: string[], timeoutMs: number) => Promise<void>;

/**
 * ブラウザを起動し、本体のプロセスが終わるのを待つ。
 *
 * execFile は使わない。execFile は標準出力・標準エラーが閉じるまで待つが、Edge / Chrome は
 * 本体の終了後も子プロセス（クラッシュ報告など）がそれを開いたままにすることがあり、
 * 印刷が終わっても戻ってこなくなる。本体の exit だけを見る。
 */
const runBrowser: RunBrowser = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      // 最後のほうだけあれば十分
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(vscode.l10n.t("The browser did not finish within {0} seconds.", timeoutMs / 1000)));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      // 子プロセスが掴んでいても待たないよう、こちらから手放す
      child.stderr?.destroy();
      if (code === 0) {
        resolve();
      } else {
        const detail = stderr.trim().split("\n").slice(-3).join("\n");
        reject(new Error(`exit code ${code}${detail ? `\n${detail}` : ""}`));
      }
    });
  });

/**
 * HTML を PDF に印刷し、その中身を返す。作業用の一時フォルダは最後に消す。
 * 書き込みは呼び出し側（vscode.workspace.fs）に任せる。リモートのワークスペースでも
 * 保存先に書けるようにするため。
 */
export async function printHtmlToPdf(options: {
  browserPath: string;
  html: string;
  timeoutMs?: number;
  run?: RunBrowser;
}): Promise<Uint8Array> {
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mitamama-pdf-"));
  try {
    const htmlPath = path.join(work, "document.html");
    const pdfPath = path.join(work, "document.pdf");
    await fs.promises.writeFile(htmlPath, options.html, "utf8");
    await (options.run ?? runBrowser)(
      options.browserPath,
      browserArgs({ htmlPath, pdfPath, profileDir: path.join(work, "profile") }),
      options.timeoutMs ?? 120_000,
    );
    // 失敗しても終了コード 0 で終わるブラウザがあるので、PDF ができたかで判断する
    const pdf = await fs.promises.readFile(pdfPath).catch(() => undefined);
    if (!pdf || pdf.length === 0) {
      throw new Error(vscode.l10n.t("The browser did not produce a PDF."));
    }
    return new Uint8Array(pdf);
  } finally {
    // ブラウザの終了直後はプロファイルのファイルがまだ掴まれていることがある（Windows）
    await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
