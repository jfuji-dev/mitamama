// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  codeBlockLanguage,
  forEachCodeBlock,
  keepFocusedSourceEditorOpen,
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

describe("keepFocusedSourceEditorOpen", () => {
  // Crepe のコードブロック（常時プレビュー）の DOM を最低限だけ組み立てる。
  // トグルボタンは Crepe 同様、押されたら .codemirror-host の hidden を外す。
  function previewBlock() {
    const block = codeBlock("mermaid");
    block.classList.add("is-code-preview-block");
    const toggle = document.createElement("button");
    toggle.className = "preview-toggle-button";
    const host = document.createElement("div");
    host.className = "codemirror-host";
    const content = document.createElement("div");
    content.className = "cm-content";
    content.tabIndex = 0;
    host.append(content);
    toggle.addEventListener("click", () => host.classList.remove("hidden"));
    block.append(toggle, host);
    document.body.append(block);
    return { block, host, content, toggle };
  }

  let frames: FrameRequestCallback[];
  const flushFrame = () => {
    const pending = frames;
    frames = [];
    for (const cb of pending) {
      cb(0);
    }
  };

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("入力中のエディタが隠されたら、ソース表示に戻してフォーカスを返す", () => {
    const { host, content } = previewBlock();
    content.focus();

    keepFocusedSourceEditorOpen();
    // Crepe がプレビューを反映してソースを隠し、フォーカスが外れる。
    host.classList.add("hidden");
    content.blur();
    flushFrame();
    expect(host.classList.contains("hidden")).toBe(false);
    flushFrame();
    expect(document.activeElement).toBe(content);
  });

  it("フォーカスが無いブロック（読んでいるだけ）はプレビューだけの表示のまま", () => {
    const { host, toggle } = previewBlock();
    let clicked = false;
    toggle.addEventListener("click", () => (clicked = true));

    keepFocusedSourceEditorOpen();
    host.classList.add("hidden");
    flushFrame();
    expect(clicked).toBe(false);
    expect(host.classList.contains("hidden")).toBe(true);
  });

  it("隠されなかったときはトグルを押さない（ソースを開いて書いているときに閉じてしまわない）", () => {
    const { content, toggle } = previewBlock();
    let clicked = false;
    toggle.addEventListener("click", () => (clicked = true));
    content.focus();

    keepFocusedSourceEditorOpen();
    flushFrame();
    expect(clicked).toBe(false);
  });
});
