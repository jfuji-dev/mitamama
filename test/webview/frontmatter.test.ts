// @vitest-environment jsdom
import { TextSelection } from "@milkdown/kit/prose/state";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Webview の外側（VSCode ホストと ResizeObserver）はテストでは使わないので差し替える。
vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const { createMarkdownEditor } = await import("../../src/webview/editor");

type Editor = Awaited<ReturnType<typeof createMarkdownEditor>>;

let editor: Editor;
let root: HTMLElement;
let changes: string[];

beforeEach(async () => {
  changes = [];
  root = document.createElement("div");
  document.body.replaceChildren(root);
  editor = await createMarkdownEditor({
    root,
    onMarkdownChange: (markdown) => changes.push(markdown),
  });
});

/** ProseMirror 文書の構造（ノード名と中身）を文字列で見る。 */
function structure(): string | undefined {
  return editor.withView((view) => view.state.doc.toString());
}

/**
 * 本文を流し込んでから 1 文字入れて取り消し、送り返された Markdown を返す。
 *
 * setMarkdown() 自体は編集として送り返されない（editor.ts の baseline）ので、
 * 「ユーザーが触ったあとファイルに書かれる内容」を見るにはこうして
 * 実際に編集を起こす必要がある。markdownUpdated は Milkdown 内部で
 * 200ms デバウンスされるため、各操作のあと待つ。
 */
async function roundTrip(markdown: string): Promise<string | undefined> {
  editor.setMarkdown(markdown);
  editor.withView((view) => view.dispatch(view.state.tr.insertText("X", 1)));
  await new Promise((resolve) => setTimeout(resolve, 300));
  editor.withView((view) => view.dispatch(view.state.tr.delete(1, 2)));
  await new Promise((resolve) => setTimeout(resolve, 300));
  return changes.at(-1);
}

describe("フロントマターの読み込み", () => {
  it("YAML フロントマターを 1 つのブロックとして読む", () => {
    editor.setMarkdown("---\ntitle: hello\ntags:\n  - a\n---\n\n# 見出し\n\n本文\n");
    expect(structure()).toBe(
      'doc(frontmatter("title: hello\\ntags:\\n  - a"), heading("見出し"), paragraph("本文"))',
    );
  });

  it("TOML フロントマター（+++）も読む", () => {
    editor.setMarkdown('+++\ntitle = "hello"\n+++\n\n本文\n');
    expect(structure()).toBe('doc(frontmatter("title = \\"hello\\""), paragraph("本文"))');
  });

  it("中身が空のフロントマターも読む", () => {
    editor.setMarkdown("---\n---\n\n本文\n");
    expect(structure()).toBe('doc(frontmatter, paragraph("本文"))');
  });

  it("本文中の `---` は今まで通り区切り線のまま", () => {
    editor.setMarkdown("# 見出し\n\n---\n\n本文\n");
    expect(structure()).toBe('doc(heading("見出し"), hr, paragraph("本文"))');
  });

  it("記法が分かるようにして描画する", () => {
    editor.setMarkdown("---\ntitle: hello\n---\n\n本文\n");
    const block = root.querySelector('[data-type="frontmatter"]');
    expect(block?.getAttribute("data-format")).toBe("yaml");
    expect(block?.textContent).toBe("title: hello");
  });
});

describe("フロントマターの書き戻し", () => {
  it("YAML フロントマターをそのまま往復させる", async () => {
    const markdown = "---\ntitle: hello\ntags:\n  - a\n---\n\n# 見出し\n\n本文\n";
    expect(await roundTrip(markdown)).toBe(markdown);
  });

  it("TOML フロントマターをそのまま往復させる", async () => {
    const markdown = '+++\ntitle = "hello"\n+++\n\n本文\n';
    expect(await roundTrip(markdown)).toBe(markdown);
  });

  it("中身が空のフロントマターをそのまま往復させる", async () => {
    const markdown = "---\n---\n\n本文\n";
    expect(await roundTrip(markdown)).toBe(markdown);
  });

  it("フロントマターを編集した内容がそのまま Markdown に出る", async () => {
    editor.setMarkdown("---\ntitle: hello\n---\n\n本文\n");
    editor.withView((view) => {
      // "title: hello" の直後（フロントマターの中身の末尾）に 1 行足す。
      const end = 1 + "title: hello".length;
      view.dispatch(view.state.tr.insertText("\ndraft: true", end));
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changes.at(-1)).toBe("---\ntitle: hello\ndraft: true\n---\n\n本文\n");
  });
});

describe("フロントマターの置ける場所", () => {
  it("本文の途中には入らない（`---` が区切り線に化けてしまうため）", () => {
    editor.setMarkdown("---\ntitle: hello\n---\n\n本文\n");
    // 末尾（本文のあと）へもう 1 つ差し込もうとする。doc の内容式が
    // `frontmatter? block+` なので、ProseMirror の整形で段落に変わる。
    editor.withView((view) => {
      const type = view.state.doc.firstChild!.type;
      view.dispatch(
        view.state.tr.insert(
          view.state.doc.content.size,
          type.create(null, view.state.schema.text("x: 1")),
        ),
      );
    });
    expect(structure()).toBe(
      'doc(frontmatter("title: hello"), paragraph("本文"), paragraph("x: 1"))',
    );
  });
});

describe("空のフロントマターの削除", () => {
  it("中身が空のときの Backspace でブロックごと消える", () => {
    editor.setMarkdown("---\n---\n\n本文\n");
    editor.withView((view) => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    });
    expect(dispatchBackspace()).toBe(true);
    expect(structure()).toBe('doc(paragraph("本文"))');
  });

  it("中身が残っているときの Backspace は通常の文字削除に任せる", () => {
    editor.setMarkdown("---\ntitle: hello\n---\n\n本文\n");
    editor.withView((view) => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    });
    expect(dispatchBackspace()).toBe(false);
    expect(structure()).toContain('frontmatter("title: hello")');
  });
});

/** Backspace キーを ProseMirror に渡し、キーマップが処理したかを返す。 */
function dispatchBackspace(): boolean {
  return (
    editor.withView((view) => {
      const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
      view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    }) ?? false
  );
}

describe("差分表示", () => {
  it("フロントマターの変更も変更ブロックとしてハイライトされる", async () => {
    editor.setMarkdown("---\ntitle: new\n---\n\n本文\n");
    editor.setDiffBase("---\ntitle: old\n---\n\n本文\n");
    // 差分の計算は編集から 150ms 後にまとめて走る（features/diffView.ts）。
    await new Promise((resolve) => setTimeout(resolve, 300));
    const highlighted = root.querySelector('[data-type="frontmatter"][class*="wysiwyg-diff-"]');
    expect(highlighted).not.toBeNull();
  });

  it("離れた 2 行を変えても、変更前のフロントマターは 1 回だけ表示する", async () => {
    editor.setMarkdown("---\ntitle: new\nb: 1\ndate: 2026\n---\n\n本文\n");
    editor.setDiffBase("---\ntitle: old\nb: 1\ndate: 2020\n---\n\n本文\n");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(root.querySelectorAll(".wysiwyg-diff-removed-block")).toHaveLength(1);
  });

  it("フロントマターが同じなら差分にならない", async () => {
    editor.setMarkdown("---\ntitle: same\n---\n\n本文\n");
    editor.setDiffBase("---\ntitle: same\n---\n\n本文\n");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(root.querySelectorAll("[class^='wysiwyg-diff-']")).toHaveLength(0);
  });
});
