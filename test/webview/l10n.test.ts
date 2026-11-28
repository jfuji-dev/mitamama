// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { L10N_ELEMENT_ID } from "../../src/messages";
import { resetL10nForTest, t } from "../../src/webview/l10n";

function embedBundle(text: string): void {
  const script = document.createElement("script");
  script.type = "application/json";
  script.id = L10N_ELEMENT_ID;
  script.textContent = text;
  document.body.appendChild(script);
}

afterEach(() => {
  document.body.innerHTML = "";
  resetL10nForTest();
});

describe("t", () => {
  it("バンドルが無ければ原文（英語）を返す", () => {
    expect(t("Copy code")).toBe("Copy code");
  });

  it("バンドルにあれば訳文を返す", () => {
    embedBundle(JSON.stringify({ "Copy code": "コードをコピー" }));
    expect(t("Copy code")).toBe("コードをコピー");
  });

  it("{0} などを差し込む", () => {
    embedBundle(JSON.stringify({ "Link target not found: {0}": "リンク先が見つかりません: {0}" }));
    expect(t("Link target not found: {0}", "a.md")).toBe("リンク先が見つかりません: a.md");
    expect(t("Missing {0} and {1}", "x")).toBe("Missing x and {1}");
  });

  it("壊れたバンドルは無視して原文を返す", () => {
    embedBundle("{not json");
    expect(t("Copy code")).toBe("Copy code");
  });
});
