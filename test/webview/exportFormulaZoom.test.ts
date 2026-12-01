// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  markFormulasForPrint,
  markFormulasInDetachedClone,
  printZoom,
  PRINT_ZOOM_PROPERTY,
} from "../../src/webview/features/exportFormulaZoom";

describe("printZoom", () => {
  it("収まる数式は縮めない", () => {
    expect(printZoom(600, 680)).toBeUndefined();
    expect(printZoom(680, 680)).toBeUndefined();
  });

  it("はみ出す数式は、1px の余裕を残して収まる倍率（小数 3 桁で切り捨て）", () => {
    // (680 - 1) / 735 = 0.9238...
    expect(printZoom(735, 680)).toBe(0.923);
    expect(735 * printZoom(735, 680)!).toBeLessThanOrEqual(679);
  });

  it("測れなかった（0 や NaN）ときは何もしない", () => {
    expect(printZoom(0, 680)).toBeUndefined();
    expect(printZoom(Number.NaN, 680)).toBeUndefined();
    expect(printZoom(735, 0)).toBeUndefined();
  });
});

/** Crepe の数式ブロックのプレビュー（描画済み）を、必要な所だけ再現する。 */
function formula(id: string): string {
  return `<div class="milkdown-code-block is-code-preview-block"><div class="preview-panel"><div class="preview"><span class="katex-display" data-id="${id}"><span class="katex"><span class="katex-html"><span class="base"></span></span></span></span></div></div></div>`;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("markFormulasForPrint", () => {
  it("はみ出す数式にだけ --print-zoom を書き込み、字下げのぶん使える幅を狭くする", () => {
    document.body.innerHTML = `<div class="ProseMirror">${formula("short")}${formula("long")}${formula("indented")}</div>`;
    const sizes: Record<string, { contentWidth: number; inset: number }> = {
      short: { contentWidth: 300, inset: 0 },
      long: { contentWidth: 735, inset: 0 },
      // 本文の幅には収まるが、リストの字下げ（40px）のぶんはみ出す
      indented: { contentWidth: 660, inset: 40 },
    };
    const marked = markFormulasForPrint(document.body, 680, (el) => sizes[(el as HTMLElement).dataset.id!]);

    expect(marked).toBe(2);
    const zoomOf = (id: string) =>
      document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.style.getPropertyValue(PRINT_ZOOM_PROPERTY);
    expect(zoomOf("short")).toBe("");
    expect(zoomOf("long")).toBe("0.923");
    // (680 - 40 - 1) / 660 = 0.9681...
    expect(zoomOf("indented")).toBe("0.968");
  });
});

describe("markFormulasInDetachedClone", () => {
  it("測るあいだだけ複製を文書に入れ、終わったら外す（元の文書は変えない）", async () => {
    document.body.innerHTML = `<div id="app"><div class="milkdown"><div class="ProseMirror">${formula("a")}</div></div></div>`;
    const clone = document.getElementById("app")!.cloneNode(true) as HTMLElement;
    const before = document.body.innerHTML;

    // jsdom はレイアウトしないので幅は測れず 0 になり、何も書き込まれない。ここでは出し入れだけを見る。
    await markFormulasInDetachedClone(clone, 680, 1000);

    expect(clone.isConnected).toBe(false);
    expect(document.body.innerHTML).toBe(before);
    expect(document.querySelectorAll("#app")).toHaveLength(1);
  });

  it("数式がなければ文書に入れない", async () => {
    const clone = document.createElement("div");
    clone.innerHTML = "<p>text</p>";
    await markFormulasInDetachedClone(clone, 680, 1000);
    expect(clone.isConnected).toBe(false);
    expect(document.body.children).toHaveLength(0);
  });
});
