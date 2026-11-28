// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { enableLinkOpening, findHeading } from "../../src/webview/features/links";

const onOpen = vi.fn();

beforeAll(() => enableLinkOpening(onOpen));

beforeEach(() => {
  onOpen.mockClear();
  document.body.innerHTML = `
    <div contenteditable="true"><p><a id="body" href="docs/usage.md"><strong>使い方</strong></a></p></div>
    <div><a id="tooltip" href="docs/design.md">docs/design.md</a></div>
    <a id="footnote" href="#fn-1" data-footnote-ref>1</a>
    <h2 id="設定-(任意)">設定 (任意)</h2>`;
});

function click(selector: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  document.querySelector(selector)!.dispatchEvent(event);
  return event;
}

describe("enableLinkOpening", () => {
  it("本文のリンクは、ただのクリックでは開かず、VSCode にも渡さない", () => {
    const bubbled = vi.fn();
    document.addEventListener("click", bubbled, { once: true });

    expect(click("#body").defaultPrevented).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
    expect(bubbled).not.toHaveBeenCalled();
    document.removeEventListener("click", bubbled);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])("本文のリンクは %o 付きのクリックで開く", (init) => {
    click("#body strong", init);

    expect(onOpen).toHaveBeenCalledExactlyOnceWith("docs/usage.md");
  });

  it("編集領域の外のリンクはクリックだけで開く", () => {
    click("#tooltip");

    expect(onOpen).toHaveBeenCalledExactlyOnceWith("docs/design.md");
  });

  it("脚注のリンクには触らない", () => {
    expect(click("#footnote").defaultPrevented).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("findHeading", () => {
  it.each(["設定-(任意)", "設定-任意", encodeURIComponent("設定-任意")])("%s で見出しを見つける", (fragment) => {
    expect(findHeading(fragment)?.tagName).toBe("H2");
  });

  it("該当が無ければ undefined", () => {
    expect(findHeading("none")).toBeUndefined();
  });
});
