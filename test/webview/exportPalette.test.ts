import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { applyColorModeToBody, applyPaletteToStyle, exportPalette } from "../../src/webview/exportPalette";

const light = exportPalette("light")!;
const dark = exportPalette("dark")!;

describe("exportPalette", () => {
  it("editor は画面のままなので配色表を持たない", () => {
    expect(exportPalette("editor")).toBeUndefined();
  });

  it("ライトとダークで同じ変数を持つ", () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  it("theme.css が本文の配色に使う --vscode-* の色をすべて持つ（足し忘れの検出）", () => {
    const css = fs.readFileSync(new URL("../../src/webview/theme.css", import.meta.url), "utf8");
    const used = new Set(Array.from(css.matchAll(/var\((--vscode-[\w-]+)/g), (m) => m[1]));
    // フォントは配色ではないので画面のものを使う
    const missing = [...used].filter((name) => !name.includes("font") && !(name in light));
    expect(missing).toEqual([]);
  });

  it("mermaid の配色が参照する --vscode-* もすべて持つ", () => {
    const source = fs.readFileSync(new URL("../../src/webview/mermaidRenderer.ts", import.meta.url), "utf8");
    const block = source.slice(source.indexOf("const THEME_VARIABLE_SOURCES"), source.indexOf("function buildVscodeThemeVariables"));
    const referenced = new Set(Array.from(block.matchAll(/"(--vscode-[\w-]+)"/g), (m) => m[1]));
    // 各変数のフォールバック候補のうち、少なくとも 1 つが表にあればよい
    const rows = Array.from(block.matchAll(/\["(\w+)",((?:\s*"--vscode-[\w-]+",?)+)\]/g), (m) => ({
      name: m[1],
      sources: Array.from(m[2].matchAll(/"(--vscode-[\w-]+)"/g), (s) => s[1]),
    }));
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter((row) => !row.sources.some((s) => s in light)).map((row) => row.name)).toEqual([]);
    expect(referenced.size).toBeGreaterThan(0);
  });
});

describe("applyPaletteToStyle", () => {
  it("配色表の変数だけを置き換え、フォントなどはそのまま、無い変数は足す", () => {
    const style =
      '--vscode-font-family: "Segoe UI", sans-serif; --vscode-editor-background: #1f1f1f; --vscode-font-size: 13px;';

    const result = applyPaletteToStyle(style, light);

    expect(result).toContain('--vscode-font-family: "Segoe UI", sans-serif;');
    expect(result).toContain("--vscode-font-size: 13px;");
    expect(result).toContain("--vscode-editor-background: #ffffff;");
    expect(result).not.toContain("#1f1f1f");
    expect(result).toContain("--vscode-chart-line: #236b8e;");
  });
});

describe("applyColorModeToBody", () => {
  it("テーマ種別のクラスと属性、GitHub スタイルの明暗を書き出す配色に合わせる", () => {
    const result = applyColorModeToBody(
      {
        class: "vscode-dark vscode-high-contrast other",
        "data-vscode-theme-kind": "vscode-dark",
        "data-color-mode": "dark",
        "data-mermaid-color-mode": "dark",
        "data-preview-style": "github",
      },
      "light",
    );
    expect(result).toEqual({
      class: "other vscode-light",
      "data-vscode-theme-kind": "vscode-light",
      "data-color-mode": "light",
      "data-mermaid-color-mode": "editor",
      "data-preview-style": "github",
    });
  });
});
