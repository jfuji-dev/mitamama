import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  browserArgs,
  browserCandidates,
  findBrowser,
  pdfPageCss,
  printableWidthPx,
  printHtmlToPdf,
} from "../src/pdfExport";

describe("browserCandidates", () => {
  it("Windows: Program Files（x86 / 64bit）とユーザー単位のインストール先で、Edge を先に探す", () => {
    const candidates = browserCandidates("win32", {
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      ProgramFiles: "C:\\Program Files",
      LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
    });
    expect(candidates[0]).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(candidates).toContain("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
    expect(candidates).toContain("C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe");
    const lastEdge = candidates.map((c) => c.endsWith("msedge.exe")).lastIndexOf(true);
    expect(candidates.findIndex((c) => c.endsWith("chrome.exe"))).toBeGreaterThan(lastEdge);
  });

  it("macOS: /Applications と ~/Applications の .app の中の実行ファイル", () => {
    const candidates = browserCandidates("darwin", { HOME: "/Users/me" });
    expect(candidates).toContain("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    expect(candidates).toContain("/Users/me/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  });

  it("Linux: PATH 上のコマンド", () => {
    const candidates = browserCandidates("linux", { PATH: ["/usr/bin", "/snap/bin"].join(path.delimiter) });
    expect(candidates).toContain("/usr/bin/google-chrome");
    expect(candidates).toContain("/snap/bin/chromium");
  });
});

describe("findBrowser", () => {
  const env = { ProgramFiles: "C:\\Program Files" };

  it("見つかった最初の候補を返す", () => {
    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    expect(findBrowser("", { platform: "win32", env, exists: (f) => f === chrome })).toBe(chrome);
  });

  it("どれも無ければ undefined", () => {
    expect(findBrowser("", { platform: "win32", env, exists: () => false })).toBeUndefined();
  });

  it("設定があればそれだけを見る（無ければ自動では探さない）", () => {
    expect(findBrowser("D:\\chrome.exe", { platform: "win32", env, exists: (f) => f === "D:\\chrome.exe" })).toBe(
      "D:\\chrome.exe",
    );
    expect(findBrowser("D:\\missing.exe", { platform: "win32", env, exists: () => true })).toBe("D:\\missing.exe");
    expect(
      findBrowser("D:\\missing.exe", { platform: "win32", env, exists: (f) => f !== "D:\\missing.exe" }),
    ).toBeUndefined();
  });
});

describe("browserArgs", () => {
  it("使い捨てのプロファイル・ヘッダーなしで、HTML を file URL で開いて印刷する", () => {
    const args = browserArgs({ htmlPath: "/tmp/w/document.html", pdfPath: "/tmp/w/document.pdf", profileDir: "/tmp/w/profile" });
    expect(args).toEqual(
      expect.arrayContaining([
        "--headless",
        "--user-data-dir=/tmp/w/profile",
        "--no-pdf-header-footer",
        "--print-to-pdf=/tmp/w/document.pdf",
      ]),
    );
    expect(args.at(-1)).toMatch(/^file:\/\/.*document\.html$/);
    // Edge 158 ではこれを付けると PDF が作られない（スクリプトは HTML の CSP で止める）
    expect(args.some((a) => a.includes("scriptEnabled"))).toBe(false);
  });
});

describe("pdfPageCss", () => {
  it("用紙サイズを @page に入れる", () => {
    expect(pdfPageCss("Letter")).toBe("@page { size: Letter; }");
  });
});

describe("printableWidthPx", () => {
  it("用紙の幅から左右の余白（1.5cm ずつ）を引いた幅を CSS px で返す", () => {
    // A4: 210mm - 30mm = 180mm、Letter: 215.9mm - 30mm = 185.9mm（96px = 1in = 25.4mm）
    expect(printableWidthPx("A4")).toBe(680);
    expect(printableWidthPx("Letter")).toBe(702);
  });
});

describe("printHtmlToPdf", () => {
  /** --print-to-pdf= の値を取り出す。 */
  const pdfPathOf = (args: string[]) => args.find((a) => a.startsWith("--print-to-pdf="))!.slice("--print-to-pdf=".length);

  it("HTML を一時ファイルに書いてブラウザに渡し、できた PDF を返して一時フォルダを消す", async () => {
    let seenHtml = "";
    let workDir = "";
    const pdf = await printHtmlToPdf({
      browserPath: "browser",
      html: "<p>こんにちは</p>",
      run: async (file, args, timeoutMs) => {
        expect(file).toBe("browser");
        expect(timeoutMs).toBeGreaterThan(0);
        const pdfPath = pdfPathOf(args);
        workDir = path.dirname(pdfPath);
        seenHtml = await fs.readFile(path.join(workDir, "document.html"), "utf8");
        await fs.writeFile(pdfPath, "%PDF-1.4");
      },
    });

    expect(seenHtml).toBe("<p>こんにちは</p>");
    expect(new TextDecoder().decode(pdf)).toBe("%PDF-1.4");
    await expect(fs.stat(workDir)).rejects.toThrow();
  });

  it("ブラウザが終了しても PDF ができていなければ失敗にする", async () => {
    await expect(printHtmlToPdf({ browserPath: "browser", html: "", run: async () => {} })).rejects.toThrow(
      "The browser did not produce a PDF.",
    );
  });

  it("ブラウザが異常終了したらそのエラーを伝え、一時フォルダは消す", async () => {
    let workDir = "";
    await expect(
      printHtmlToPdf({
        browserPath: "browser",
        html: "",
        run: async (_file, args) => {
          workDir = path.dirname(pdfPathOf(args));
          throw new Error("exit code 21");
        },
      }),
    ).rejects.toThrow("exit code 21");
    await expect(fs.stat(workDir)).rejects.toThrow();
  });
});
