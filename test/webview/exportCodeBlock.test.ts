// @vitest-environment jsdom
import { languages } from "@codemirror/language-data";
import { describe, expect, it } from "vitest";
import { exportCodeHighlightCss, renderCodeBlockForExport } from "../../src/webview/features/exportCodeBlock";

describe("renderCodeBlockForExport", () => {
  it("1 行ずつ行番号と本文に分け、空行も 1 行として残す", async () => {
    const el = await renderCodeBlockForExport(document, "a\n\nb", "", languages);

    const lines = Array.from(el.querySelectorAll(".export-code-line"));
    expect(lines.map((line) => line.querySelector(".export-code-number")?.textContent)).toEqual(["1", "2", "3"]);
    expect(lines.map((line) => line.querySelector(".export-code-text")?.textContent)).toEqual(["a", "", "b"]);
    expect(lines[1].querySelector(".export-code-text br")).not.toBeNull();
  });

  it("画面と同じ言語定義と one-dark の定義で色分けする", async () => {
    const source = 'function greet(name: string) {\n  return `hi ${name}`;\n}';
    const el = await renderCodeBlockForExport(document, source, "ts", languages);

    // 文字はそのまま（色分けで欠けたり増えたりしない）
    const text = Array.from(el.querySelectorAll(".export-code-text"), (line) => line.textContent).join("\n");
    expect(text).toBe(source);
    // キーワードなどがクラス付きの span になっている
    const keyword = Array.from(el.querySelectorAll(".export-code-text span")).find((span) => span.textContent === "function");
    expect(keyword?.className).toMatch(/\S/);
    // そのクラスの CSS が書き出しに添えられる
    const css = exportCodeHighlightCss();
    expect(css).toContain(`.${keyword!.className.split(" ")[0]}`);
  });

  it("知らない言語は色分けせずにそのまま出す", async () => {
    const el = await renderCodeBlockForExport(document, "foo <bar>", "no-such-language", languages);
    expect(el.querySelector(".export-code-text")?.innerHTML).toBe("foo &lt;bar&gt;");
  });
});
