// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  codeBlockLanguage,
  forEachCodeBlock,
  labelCodeBlockTools,
  markPreviewOnlyCodeBlock,
} from "../../src/webview/codeBlockDom";

function codeBlock(language?: string): HTMLElement {
  const block = document.createElement("div");
  block.className = "milkdown-code-block";
  if (language !== undefined) {
    const button = document.createElement("button");
    button.className = "language-button";
    button.textContent = language;
    block.append(button);
  }
  return block;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("codeBlockLanguage", () => {
  it("言語ボタンのテキストを小文字・トリムして返す", () => {
    expect(codeBlockLanguage(codeBlock("  Mermaid \n"))).toBe("mermaid");
  });

  it("言語ボタンが無ければ空文字", () => {
    expect(codeBlockLanguage(codeBlock())).toBe("");
  });
});

describe("forEachCodeBlock", () => {
  it("ルート配下のコードブロックだけを言語名つきで走査する", () => {
    const root = document.createElement("div");
    const nested = document.createElement("section");
    nested.append(codeBlock("TypeScript"));
    root.append(codeBlock("mermaid"), nested, document.createElement("pre"));
    document.body.append(root, codeBlock("outside"));

    const seen: string[] = [];
    forEachCodeBlock(root, (block, language) => {
      expect(block.classList.contains("milkdown-code-block")).toBe(true);
      seen.push(language);
    });

    expect(seen).toEqual(["mermaid", "typescript"]);
  });
});

describe("markPreviewOnlyCodeBlock", () => {
  it.each(["mermaid", "latex"])("%s にはクラスを付ける", (language) => {
    const block = codeBlock();
    markPreviewOnlyCodeBlock(block, language);
    expect(block.classList.contains("is-code-preview-block")).toBe(true);
  });

  it.each(["", "typescript", "Mermaid"])("%j には付けない", (language) => {
    const block = codeBlock();
    markPreviewOnlyCodeBlock(block, language);
    expect(block.classList.contains("is-code-preview-block")).toBe(false);
  });

  it("言語が変わったらクラスを外す", () => {
    const block = codeBlock();
    markPreviewOnlyCodeBlock(block, "mermaid");
    markPreviewOnlyCodeBlock(block, "javascript");
    expect(block.classList.contains("is-code-preview-block")).toBe(false);
  });
});

describe("labelCodeBlockTools", () => {
  it("アイコンだけのボタンに名前を付ける", () => {
    const block = codeBlock("typescript");
    block.insertAdjacentHTML("beforeend", '<div class="tools"><button class="copy-button"></button></div>');

    labelCodeBlockTools(block);

    const button = block.querySelector(".copy-button")!;
    expect(button.getAttribute("title")).toBe("Copy code");
    expect(button.getAttribute("aria-label")).toBe("Copy code");
  });
});
