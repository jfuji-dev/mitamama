import { beforeEach, describe, expect, it } from "vitest";
import {
  affectsPreviewStyle,
  getImageFolder,
  getPreviewStyleState,
  normalizeImageFolder,
  updateImageFolder,
  updateMermaidLayout,
  updateMermaidLook,
  updatePreviewStyle,
  validateImageFolderInput,
} from "../src/config";
import { __fileUri, __getConfig, __reset, __setColorTheme, __setConfig, ColorThemeKind } from "./mocks/vscode";

beforeEach(() => {
  __reset();
});

describe("validateImageFolderInput", () => {
  it.each(["img", "assets/images", "  img  ", "a\\b", "./img"])("相対パス %j は通す", (value) => {
    expect(validateImageFolderInput(value)).toBeUndefined();
  });

  it.each(["", "   "])("空 %j は弾く", (value) => {
    expect(validateImageFolderInput(value)).toBe("Enter a folder.");
  });

  it("絶対パスは弾く", () => {
    expect(validateImageFolderInput("/tmp/img")).toBe(
      "Enter a path relative to the Markdown file.",
    );
  });

  it.each(["..", "../img", "a/../b", "..\\img", "a\\..\\b"])("'..' を含む %j は弾く", (value) => {
    expect(validateImageFolderInput(value)).toBe("Paths containing '..' are not allowed.");
  });

  it("'..' を名前の一部に含むだけなら通す", () => {
    expect(validateImageFolderInput("img..backup")).toBeUndefined();
  });
});

describe("normalizeImageFolder", () => {
  it.each([
    ["img", "img"],
    ["  img  ", "img"],
    ["assets\\images", "assets/images"],
    ["assets\\\\images\\", "assets/images"],
    ["img///", "img"],
  ])("%j → %j", (input, expected) => {
    expect(normalizeImageFolder(input)).toBe(expected);
  });
});

describe("getPreviewStyleState", () => {
  it("未設定なら default", () => {
    expect(getPreviewStyleState().style).toBe("default");
  });

  it("設定値を反映する", () => {
    __setConfig("mitamama.previewStyle", "github");
    expect(getPreviewStyleState().style).toBe("github");
  });

  it("不正な設定値は default にフォールバックする", () => {
    __setConfig("mitamama.previewStyle", "solarized");
    expect(getPreviewStyleState().style).toBe("default");
  });

  it.each([
    [ColorThemeKind.Light, "light"],
    [ColorThemeKind.HighContrastLight, "light"],
    [ColorThemeKind.Dark, "dark"],
    [ColorThemeKind.HighContrast, "dark"],
  ] as const)("テーマ種別 %i は %s", (kind, expected) => {
    __setColorTheme(kind);
    expect(getPreviewStyleState().colorMode).toBe(expected);
  });

  it("未設定なら mermaidLook は classic", () => {
    expect(getPreviewStyleState().mermaidLook).toBe("classic");
  });

  it("mermaidLook の設定値を反映する", () => {
    __setConfig("mitamama.mermaidLook", "handDrawn");
    expect(getPreviewStyleState().mermaidLook).toBe("handDrawn");
  });

  it("不正な mermaidLook は classic にフォールバックする", () => {
    __setConfig("mitamama.mermaidLook", "bogus");
    expect(getPreviewStyleState().mermaidLook).toBe("classic");
  });

  it("未設定なら mermaidLayout は dagre", () => {
    expect(getPreviewStyleState().mermaidLayout).toBe("dagre");
  });

  it("mermaidLayout の設定値を反映する", () => {
    __setConfig("mitamama.mermaidLayout", "elk");
    expect(getPreviewStyleState().mermaidLayout).toBe("elk");
  });

  it.each([
    [undefined, "light"],
    ["dark", "dark"],
    ["bogus", "light"],
  ])("mermaidCopyTheme の設定値 %s は %s になる", (value, expected) => {
    if (value) {
      __setConfig("mitamama.mermaidCopyTheme", value);
    }
    expect(getPreviewStyleState().mermaidCopyTheme).toBe(expected);
  });

  it.each([
    [undefined, "editor"],
    ["light", "light"],
    ["bogus", "editor"],
  ])("mermaidColorMode の設定値 %s は %s になる", (value, expected) => {
    if (value) {
      __setConfig("mitamama.mermaidColorMode", value);
    }
    expect(getPreviewStyleState().mermaidColorMode).toBe(expected);
  });

  it("不正な mermaidLayout は dagre にフォールバックする", () => {
    __setConfig("mitamama.mermaidLayout", "bogus");
    expect(getPreviewStyleState().mermaidLayout).toBe("dagre");
  });
});

describe("updatePreviewStyle / updateImageFolder / updateMermaidLook / updateMermaidLayout", () => {
  it("設定値を書き込む", async () => {
    await updatePreviewStyle("github");
    await updateImageFolder("assets");
    await updateMermaidLook("handDrawn");
    await updateMermaidLayout("elk");
    expect(__getConfig("mitamama.previewStyle")).toBe("github");
    expect(__getConfig("mitamama.imageFolder")).toBe("assets");
    expect(__getConfig("mitamama.mermaidLook")).toBe("handDrawn");
    expect(__getConfig("mitamama.mermaidLayout")).toBe("elk");
  });
});

describe("getImageFolder", () => {
  it("未設定なら img", () => {
    expect(getImageFolder(__fileUri("/doc"))).toBe("img");
  });

  it("設定値を反映する", () => {
    __setConfig("mitamama.imageFolder", "assets/images");
    expect(getImageFolder(__fileUri("/doc"))).toBe("assets/images");
  });
});

describe("affectsPreviewStyle", () => {
  it("previewStyle のキーで判定する", () => {
    const sections: string[] = [];
    const event = {
      affectsConfiguration: (section: string) => {
        sections.push(section);
        return true;
      },
    };
    expect(affectsPreviewStyle(event)).toBe(true);
    expect(sections).toEqual(["mitamama.previewStyle"]);
  });

  it("mermaidColorMode のキーでも判定する", () => {
    const event = {
      affectsConfiguration: (section: string) => section === "mitamama.mermaidColorMode",
    };
    expect(affectsPreviewStyle(event)).toBe(true);
  });

  it("mermaidLook のキーでも判定する", () => {
    const event = {
      affectsConfiguration: (section: string) => section === "mitamama.mermaidLook",
    };
    expect(affectsPreviewStyle(event)).toBe(true);
  });

  it("mermaidLayout のキーでも判定する", () => {
    const event = {
      affectsConfiguration: (section: string) => section === "mitamama.mermaidLayout",
    };
    expect(affectsPreviewStyle(event)).toBe(true);
  });

  it("どちらのキーにも当てはまらなければ false", () => {
    const event = { affectsConfiguration: () => false };
    expect(affectsPreviewStyle(event)).toBe(false);
  });
});
