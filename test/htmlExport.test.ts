import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type * as vscode from "vscode";
import {
  buildExportHtml,
  chooseExportTarget,
  inlineLocalImages,
  readExtensionStyleSheet,
  readLocalImage,
  renderExportHtml,
} from "../src/htmlExport";
import type { ExportSnapshot } from "../src/messages";
import { __fileUri, __reset, Uri, window } from "./mocks/vscode";

let tmpDir: string;

beforeEach(async () => {
  __reset();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mitamama-export-"));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe("buildExportHtml", () => {
  const base = {
    title: "doc",
    lang: "ja",
    css: [],
    htmlStyle: "",
    bodyAttributes: {},
    bodyHtml: "<p>本文</p>",
  };

  it("本文を #app の中に入れる（CSS が #app 起点のため）", () => {
    const html = buildExportHtml(base);
    expect(html).toContain('<div id="app"><p>本文</p></div>');
    expect(html).toContain('<html lang="ja"');
    expect(html).not.toContain("<script");
  });

  it("CSP でスクリプトの実行を止める（本文に紛れ込んだものも含めて）", () => {
    expect(buildExportHtml(base)).toContain(
      `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'">`,
    );
  });

  it("テーマの CSS 変数と body の属性をそのまま移す", () => {
    const html = buildExportHtml({
      ...base,
      htmlStyle: '--vscode-font-family: "Segoe UI"; --vscode-editor-background: #fff;',
      bodyAttributes: { class: "vscode-light", "data-preview-style": "github" },
    });
    expect(html).toContain('style="--vscode-font-family: &quot;Segoe UI&quot;; --vscode-editor-background: #fff;"');
    expect(html).toContain('<body class="vscode-light" data-preview-style="github">');
  });

  it("タイトルをエスケープする", () => {
    expect(buildExportHtml({ ...base, title: "a<b>&c" })).toContain("<title>a&lt;b&gt;&amp;c</title>");
  });

  it("CSS の中の </style> で style 要素が閉じないようにする", () => {
    const html = buildExportHtml({ ...base, css: ['a::after { content: "</style><script>" }'] });
    expect(html).not.toContain("</style><script>");
  });
});

describe("inlineLocalImages / readLocalImage", () => {
  const read = (src: string) => readLocalImage(__fileUri(tmpDir), src);

  it("相対パスの画像を data URL にする", async () => {
    await fs.mkdir(path.join(tmpDir, "img"));
    await fs.writeFile(path.join(tmpDir, "img", "a.png"), PNG_BYTES);
    const html = await inlineLocalImages('<p><img src="./img/a.png" alt="x"></p>', read);
    expect(html).toBe(`<p><img src="data:image/png;base64,${PNG_BYTES.toString("base64")}" alt="x"></p>`);
  });

  it("パーセントエンコードと実体参照を戻してからファイルを探す", async () => {
    await fs.writeFile(path.join(tmpDir, "a b&c.png"), PNG_BYTES);
    const html = await inlineLocalImages('<img src="a%20b&amp;c.png">', read);
    expect(html).toContain("data:image/png;base64,");
  });

  it("ファイル名の # や % がエンコードされていても見つける", async () => {
    await fs.writeFile(path.join(tmpDir, "a#1%.png"), PNG_BYTES);
    const html = await inlineLocalImages('<img src="a%231%25.png">', read);
    expect(html).toContain("data:image/png;base64,");
  });

  it("リモート・data URL・見つからない画像・画像でないファイルはそのまま残す", async () => {
    await fs.writeFile(path.join(tmpDir, "notes.txt"), "secret");
    const input = [
      '<img src="https://example.com/a.png">',
      '<img src="data:image/png;base64,AAAA">',
      '<img src="missing.png">',
      '<img src="notes.txt">',
    ].join("");
    expect(await inlineLocalImages(input, read)).toBe(input);
  });
});

describe("readExtensionStyleSheet", () => {
  /**
   * 本物の asWebviewUri は https://file+.vscode-resource.vscode-cdn.net/... を返し、
   * toString() ではホスト名の + が %2B になる。ブラウザの sheet.href は + のまま。
   */
  const webview = {
    asWebviewUri: (uri: Uri) => ({
      toString: () => `https://file%2B.vscode-resource.vscode-cdn.net${uri.path}`,
    }),
  } as unknown as vscode.Webview;
  const hrefFor = (relative: string) =>
    `https://file+.vscode-resource.vscode-cdn.net${Uri.joinPath(Uri.file(tmpDir), "dist", relative).path}`;

  beforeEach(async () => {
    await fs.mkdir(path.join(tmpDir, "dist"));
    await fs.writeFile(path.join(tmpDir, "dist", "webview.css"), "body { color: red; }");
  });

  it("dist/ 配下の CSS を読む（URL の正規化の違いは吸収する）", async () => {
    expect(await readExtensionStyleSheet(hrefFor("webview.css"), webview, __fileUri(tmpDir))).toBe(
      "body { color: red; }",
    );
  });

  it("dist/ の外や CSS 以外は読まない", async () => {
    await fs.writeFile(path.join(tmpDir, "package.json"), "{}");
    expect(await readExtensionStyleSheet(hrefFor("../package.json"), webview, __fileUri(tmpDir))).toBeUndefined();
    expect(await readExtensionStyleSheet(hrefFor("webview.js"), webview, __fileUri(tmpDir))).toBeUndefined();
    expect(await readExtensionStyleSheet("https://example.com/x.css", webview, __fileUri(tmpDir))).toBeUndefined();
  });
});

describe("renderExportHtml", () => {
  const snapshot: ExportSnapshot = {
    bodyHtml: '<div class="milkdown"><img src="img/a.png"></div>',
    styleSheets: [{ css: "/* vscode default */" }, { href: "https://ext/webview.css" }, { css: "/* cm */" }],
    htmlStyle: "--vscode-editor-background: #fff;",
    bodyAttributes: { class: "vscode-light" },
  };

  it("スタイルシートを順番どおりに埋め込み、画像も埋め込む", async () => {
    await fs.mkdir(path.join(tmpDir, "img"));
    await fs.writeFile(path.join(tmpDir, "img", "a.png"), PNG_BYTES);

    const html = await renderExportHtml({
      documentUri: __fileUri(path.join(tmpDir, "doc.md")),
      snapshot,
      resolveStyleSheet: async (href: string) => (href === "https://ext/webview.css" ? "/* webview.css */" : undefined),
      extraCss: "/* extra */",
    });

    const order = ["/* vscode default */", "/* webview.css */", "/* cm */", "/* extra */"].map((css) =>
      html.indexOf(css),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("<title>doc</title>");
  });
});

describe("chooseExportTarget", () => {
  it("既定は .md と同じフォルダの同じ名前で、形式に合わせた拡張子", async () => {
    const target = Uri.file(path.join(tmpDir, "out.pdf"));
    window.showSaveDialog.mockResolvedValueOnce(target);

    const result = await chooseExportTarget(__fileUri(path.join(tmpDir, "doc.markdown")), "pdf");

    expect(result).toBe(target);
    const options = window.showSaveDialog.mock.calls[0][0] as { defaultUri: Uri; filters: unknown };
    expect(options.defaultUri.path).toBe(Uri.file(path.join(tmpDir, "doc.pdf")).path);
    expect(options.filters).toEqual({ PDF: ["pdf"] });
  });

  it("差分タブの元の版（git:）でも、既定の保存先は実ファイルの隣", async () => {
    const gitUri = Uri.from({ scheme: "git", path: Uri.file(path.join(tmpDir, "doc.md")).path, query: "{}" });
    await chooseExportTarget(gitUri as unknown as vscode.Uri, "html");
    const options = window.showSaveDialog.mock.calls[0][0] as { defaultUri: Uri };
    expect(options.defaultUri.scheme).toBe("file");
    expect(options.defaultUri.query).toBe("");
    expect(options.defaultUri.path.endsWith("/doc.html")).toBe(true);
  });
});
