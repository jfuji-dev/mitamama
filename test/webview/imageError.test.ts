// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { enableImageErrorNotice } from "../../src/webview/features/imageError";

let root: HTMLElement;

// Crepe の画像のノードビュー DOM を、必要な所だけ再現する。
beforeEach(() => {
  document.body.innerHTML = `
    <div id="app">
      <div class="milkdown-image-block"><div class="image-wrapper"><img id="block" src="./img/a.png" alt=""></div></div>
      <p><span class="milkdown-image-inline"><img id="inline" src="./img/b.png"></span></p>
      <p><img id="other" src="./img/c.png"></p>
    </div>`;
  root = document.getElementById("app")!;
  enableImageErrorNotice(root);
});

/** 本物と同じく、バブリングしないイベントを送る。 */
function fire(id: string, type: "error" | "load"): void {
  document.getElementById(id)!.dispatchEvent(new Event(type));
}

const notice = (id: string) => document.getElementById(id)!.parentElement!.getAttribute("data-image-error");

describe("enableImageErrorNotice", () => {
  it.each([
    ["block", "./img/a.png"],
    ["inline", "./img/b.png"],
  ])("読み込めない画像（%s）の枠に、書かれたままのパスを出す", (id, src) => {
    fire(id, "error");

    expect(notice(id)).toBe(`Cannot load image: ${src}`);
  });

  it("読み込めるようになったら表示を消す", () => {
    fire("block", "error");
    fire("block", "load");

    expect(notice("block")).toBeNull();
  });

  it("長い src は途中で切る", () => {
    document.getElementById("block")!.setAttribute("src", `data:image/png;base64,${"A".repeat(5000)}`);
    fire("block", "error");

    expect(notice("block")!.length).toBeLessThan(250);
  });

  it("Crepe の枠の外にある画像には何もしない", () => {
    fire("other", "error");

    expect(root.querySelector("[data-image-error]")).toBeNull();
  });
});
