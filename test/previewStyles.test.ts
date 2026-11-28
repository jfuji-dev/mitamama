import { describe, expect, it } from "vitest";
import { DEFAULT_PREVIEW_STYLE, isPreviewStyle, PREVIEW_STYLES } from "../src/previewStyles";

describe("isPreviewStyle", () => {
  it.each(PREVIEW_STYLES.map((s) => s.value))("一覧にある %s は true", (value) => {
    expect(isPreviewStyle(value)).toBe(true);
  });

  it.each(["", "GitHub", "dark", "unknown"])("一覧にない %j は false", (value) => {
    expect(isPreviewStyle(value)).toBe(false);
  });
});

describe("DEFAULT_PREVIEW_STYLE", () => {
  it("一覧に含まれる", () => {
    expect(isPreviewStyle(DEFAULT_PREVIEW_STYLE)).toBe(true);
  });
});
