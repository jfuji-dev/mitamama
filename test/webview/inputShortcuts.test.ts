// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableLinkInputShortcuts } from "../../src/webview/features/inputShortcuts";

const onWindowKeydown = vi.fn();

beforeEach(() => {
  document.body.innerHTML =
    '<div id="app"><div class="milkdown-link-edit"><input></div><div class="other"><input></div></div>';
  // Crepe の入力欄と同じく、keydown を止める
  for (const input of document.querySelectorAll("input")) {
    input.addEventListener("keydown", (event) => event.stopPropagation());
  }
  enableLinkInputShortcuts(document.getElementById("app")!);
  window.addEventListener("keydown", onWindowKeydown);
});

afterEach(() => {
  window.removeEventListener("keydown", onWindowKeydown);
  onWindowKeydown.mockClear();
});

const press = (selector: string, init: KeyboardEventInit) =>
  document.querySelector(selector)!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));

describe("enableLinkInputShortcuts", () => {
  it.each([
    { key: "c", metaKey: true },
    { key: "x", metaKey: true },
    { key: "v", ctrlKey: true },
    { key: "a", metaKey: true },
  ])("リンクの入力欄の %o は VSCode（window）まで届く", (init) => {
    press(".milkdown-link-edit input", init);
    expect(onWindowKeydown).toHaveBeenCalledOnce();
  });

  it("ふつうの文字やほかのキー、ほかの入力欄はこれまでどおり止める", () => {
    press(".milkdown-link-edit input", { key: "c" });
    press(".milkdown-link-edit input", { key: "b", metaKey: true });
    press(".other input", { key: "c", metaKey: true });
    expect(onWindowKeydown).not.toHaveBeenCalled();
  });
});
