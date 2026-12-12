import { describe, expect, it } from "vitest";
import type * as vscode from "vscode";
import { buildL10nScript, buildWebviewHtml } from "../src/webviewHtml";
import { l10n, Uri } from "./mocks/vscode";

const CSP_SOURCE = "https://webview.test";

function fakeWebview() {
  return {
    cspSource: CSP_SOURCE,
    asWebviewUri: (uri: Uri) => `${CSP_SOURCE}${uri.path}`,
  } as unknown as vscode.Webview;
}

function build(
  previewStyle = { style: "github", colorMode: "light", mermaidLook: "classic", mermaidLayout: "dagre", mermaidColorMode: "editor", mermaidCopyTheme: "light" } as const,
) {
  return buildWebviewHtml({
    webview: fakeWebview(),
    extensionUri: Uri.file("/ext") as unknown as vscode.Uri,
    docDir: Uri.file("/workspace/docs") as unknown as vscode.Uri,
    previewStyle,
  });
}

function cspOf(html: string): string {
  const match = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  expect(match).not.toBeNull();
  return match![1];
}

describe("buildWebviewHtml", () => {
  it("script タグの nonce と CSP の nonce が一致する", () => {
    const html = build();
    const scriptNonce = /<script[^>]* nonce="([^"]+)"/.exec(html)?.[1];

    expect(scriptNonce).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(cspOf(html)).toContain(`script-src 'nonce-${scriptNonce}' 'strict-dynamic'`);
  });

  it("呼び出しごとに nonce が変わる", () => {
    const nonceOf = (html: string) => /nonce="([^"]+)"/.exec(html)?.[1];
    expect(nonceOf(build())).not.toBe(nonceOf(build()));
  });

  it("CSP は既定で全拒否し、webview の cspSource だけを許可する", () => {
    const csp = cspOf(build());
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`style-src ${CSP_SOURCE} 'unsafe-inline'`);
    expect(csp).toContain(`img-src ${CSP_SOURCE} https: data: blob:`);
    expect(csp).not.toContain("unsafe-eval");
  });

  it("base href は docDir の末尾に / を付けたもの", () => {
    expect(build()).toContain(`<base href="${CSP_SOURCE}/workspace/docs/">`);
  });

  it("バンドル済みの webview.js / webview.css を読み込む", () => {
    const html = build();
    expect(html).toContain(`src="${CSP_SOURCE}/ext/dist/webview.js"`);
    expect(html).toContain(`href="${CSP_SOURCE}/ext/dist/webview.css"`);
  });

  it("プレビュー状態を body の data 属性に反映する", () => {
    expect(
      build({ style: "github", colorMode: "light", mermaidLook: "classic", mermaidLayout: "dagre", mermaidColorMode: "editor", mermaidCopyTheme: "light" }),
    ).toContain(
      '<body data-preview-style="github" data-color-mode="light" data-mermaid-look="classic" data-mermaid-layout="dagre" data-mermaid-color-mode="editor" data-mermaid-copy-theme="light">',
    );
    expect(
      build({ style: "default", colorMode: "dark", mermaidLook: "neo", mermaidLayout: "elk", mermaidColorMode: "editor", mermaidCopyTheme: "light" } as never),
    ).toContain(
      '<body data-preview-style="default" data-color-mode="dark" data-mermaid-look="neo" data-mermaid-layout="elk" data-mermaid-color-mode="editor" data-mermaid-copy-theme="light">',
    );
  });
});

describe("buildL10nScript", () => {
  it("翻訳なしなら空オブジェクトを埋め込む", () => {
    l10n.bundle = undefined;
    expect(buildL10nScript()).toBe('<script type="application/json" id="mitamama-l10n">{}</script>');
  });

  it("訳文の < をエスケープし、script 要素を閉じさせない", () => {
    l10n.bundle = { a: "</script><b>" };
    try {
      const html = buildL10nScript();
      expect(html).not.toContain("</script><b>");
      const json = html.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
      expect(JSON.parse(json)).toEqual({ a: "</script><b>" });
    } finally {
      l10n.bundle = undefined;
    }
  });
});
