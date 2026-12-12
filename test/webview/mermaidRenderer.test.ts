// @vitest-environment jsdom
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureMermaidLook,
  renderMermaidError,
  renderMermaidForCopy,
  renderMermaidToSvg,
  renderMermaidWithThemeVariables,
  themeVariablesFromPalette,
} from "../../src/webview/mermaidRenderer";

// 本物の mermaid はレイアウト計測に実ブラウザを要するので、描画は差し替える。
vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn() },
}));

const renderMock = vi.mocked(mermaid.render);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const svgResult = (svg: string) => ({ svg, diagramType: "flowchart" }) as Awaited<
  ReturnType<typeof mermaid.render>
>;

beforeEach(() => {
  renderMock.mockReset();
  vi.mocked(mermaid.initialize).mockClear();
});

describe("configureMermaidLook", () => {
  it("VSCode 本家の \"vscode\" テーマ同様、base テーマに VSCode の CSS 変数由来の配色を渡す", () => {
    document.documentElement.style.setProperty("--vscode-editorWidget-background", "rgb(37, 37, 38)");
    document.documentElement.style.setProperty("--vscode-font-family", "Menlo");
    document.body.classList.add("vscode-dark");
    try {
      configureMermaidLook("classic", "dagre", "editor");
      expect(mermaid.initialize).toHaveBeenCalledWith(
        expect.objectContaining({ theme: "base", securityLevel: "strict", startOnLoad: false }),
      );
      const options = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0];
      expect(options?.themeVariables).toMatchObject({ darkMode: true, fontFamily: "Menlo" });
    } finally {
      document.documentElement.removeAttribute("style");
      document.body.classList.remove("vscode-dark");
    }
  });

  it("ライトテーマでは darkMode: false", () => {
    configureMermaidLook("classic", "dagre", "editor");
    const options = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0];
    expect(options?.themeVariables).toMatchObject({ darkMode: false });
  });

  it("VSCode 純正プレビューに揃えるため htmlLabels: true を使う", () => {
    configureMermaidLook("classic", "dagre", "editor");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ htmlLabels: true }));
  });

  it("構文エラー時に一時要素を body に残さないよう suppressErrorRendering: true を使う", () => {
    configureMermaidLook("classic", "dagre", "editor");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ suppressErrorRendering: true }));
  });

  it.each(["classic", "handDrawn", "neo"] as const)("look %s をそのまま mermaid へ渡す", (look) => {
    configureMermaidLook(look, "dagre", "editor");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ look }));
  });

  it("flowchart/sequence/gantt/pie のカスタム値は指定せず mermaid の既定値に任せる", () => {
    configureMermaidLook("classic", "dagre", "editor");
    const options = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0];
    expect(options).not.toHaveProperty("flowchart");
    expect(options).not.toHaveProperty("sequence");
    expect(options).not.toHaveProperty("gantt");
    expect(options).not.toHaveProperty("pie");
  });

  it.each(["dagre", "elk"] as const)("layout %s をそのまま mermaid へ渡す", (layout) => {
    configureMermaidLook("classic", layout, "editor");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ layout }));
  });
});

describe("配色の固定（mermaidColorMode）", () => {
  afterEach(() => configureMermaidLook("classic", "dagre", "editor"));

  it.each([
    ["light", "#ffffff", false],
    ["dark", "#1f1f1f", true],
  ] as const)("%s は VSCode のテーマに関係なく決まった配色にする", (mode, background, darkMode) => {
    document.body.classList.add(mode === "light" ? "vscode-dark" : "vscode-light");
    try {
      configureMermaidLook("classic", "dagre", mode);
      const options = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0];
      expect(options?.themeVariables).toMatchObject({ background, darkMode });
    } finally {
      document.body.className = "";
    }
  });

  it("「画面と同じ」で画像にするときは、固定した配色の背景で塗る", async () => {
    configureMermaidLook("classic", "dagre", "dark");
    renderMock.mockResolvedValue(
      svgResult('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><g></g></svg>'),
    );
    expect((await renderMermaidForCopy("graph TD; A-->B", "editor")).background).toBe("#1f1f1f");
  });
});

describe("renderMermaidToSvg", () => {
  it("render の結果の SVG を返し、呼び出しごとに別の ID を使う", async () => {
    renderMock.mockResolvedValue(svgResult('<svg xmlns="http://www.w3.org/2000/svg"><g></g></svg>'));

    await expect(renderMermaidToSvg("graph TD; A-->B")).resolves.toContain("<svg");
    await renderMermaidToSvg("graph TD; B-->C");

    const [firstId] = renderMock.mock.calls[0];
    const [secondId] = renderMock.mock.calls[1];
    expect(firstId).toMatch(/^mermaid-preview-\d+$/);
    expect(secondId).not.toBe(firstId);
    expect(renderMock.mock.calls[0][1]).toBe("graph TD; A-->B");
  });

  it("前の render が終わるまで次の render を始めない", async () => {
    const first = deferred<Awaited<ReturnType<typeof mermaid.render>>>();
    renderMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(svgResult("<svg></svg>"));

    const firstResult = renderMermaidToSvg("first");
    const secondResult = renderMermaidToSvg("second");

    await vi.waitFor(() => expect(renderMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(renderMock).toHaveBeenCalledTimes(1);

    first.resolve(svgResult("<svg></svg>"));
    await firstResult;
    await secondResult;
    expect(renderMock).toHaveBeenCalledTimes(2);
    expect(renderMock.mock.calls[1][1]).toBe("second");
  });

  it("1件が失敗しても後続の render は実行される", async () => {
    renderMock
      .mockRejectedValueOnce(new Error("Parse error"))
      .mockResolvedValueOnce(svgResult("<svg></svg>"));

    const failed = renderMermaidToSvg("broken");
    const succeeded = renderMermaidToSvg("graph TD; A-->B");

    await expect(failed).rejects.toThrow("Parse error");
    await expect(succeeded).resolves.toContain("<svg");
  });

  it("SVG 内のスクリプトやイベントハンドラを取り除く", async () => {
    renderMock.mockResolvedValue(
      svgResult(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><g onclick="alert(2)"><text>ok</text></g></svg>',
      ),
    );

    const svg = await renderMermaidToSvg("graph TD; A-->B");

    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("onclick");
    expect(svg).toContain("ok");
  });

  it("SVG 内の foreignObject（ノードラベル）は残す", async () => {
    renderMock.mockResolvedValue(
      svgResult(
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">label</div></foreignObject></svg>',
      ),
    );

    const svg = await renderMermaidToSvg("graph TD; A-->B");

    expect(svg.toLowerCase()).toContain("foreignobject");
    expect(svg).toContain("label");
  });
});

describe("renderMermaidToSvg のレスポンシブサイズ", () => {
  it("width(%)・max-width スタイルをそのまま返す（後処理なし）", async () => {
    const original =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100%" style="max-width: 100px;"><g></g></svg>';
    renderMock.mockResolvedValue(svgResult(original));

    const svg = await renderMermaidToSvg("graph TD; A-->B");

    expect(svg).toBe(original);
  });
});

describe("renderMermaidForCopy", () => {
  it.each([
    [undefined, "default", "#ffffff"],
    ["dark", "dark", "#1f1f1f"],
    ["editor", "base", "#ffffff"],
  ] as const)("コピー配色 %s は theme %s・背景 %s で描き、画面用の設定へ戻す", async (copyTheme, theme, background) => {
    renderMock.mockResolvedValue(
      svgResult('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'),
    );

    const result = await renderMermaidForCopy("graph TD; A-->B", copyTheme);

    expect(result.background).toBe(background);
    const [during, after] = vi.mocked(mermaid.initialize).mock.calls.map(([options]) => options);
    expect(during).toMatchObject({ theme, htmlLabels: false });
    expect(after).toMatchObject({ theme: "base", htmlLabels: true });
  });

  it("htmlLabels: false へ一時的に切り替えてから render し、終わったら true へ戻す", async () => {
    renderMock.mockResolvedValue(
      svgResult('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><g></g></svg>'),
    );

    await renderMermaidForCopy("graph TD; A-->B");

    const calls = vi.mocked(mermaid.initialize).mock.calls.map(([options]) => options);
    expect(calls.at(-2)).toEqual(expect.objectContaining({ htmlLabels: false, suppressErrorRendering: true }));
    expect(calls.at(-1)).toEqual(expect.objectContaining({ htmlLabels: true, suppressErrorRendering: true }));
  });

  it("明示的な width/height(px) を持つ SVG を返す（実寸そのまま）", async () => {
    renderMock.mockResolvedValue(
      svgResult('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><g></g></svg>'),
    );

    const { svg, width, height } = await renderMermaidForCopy("graph TD; A-->B");

    expect(width).toBe(100);
    expect(height).toBe(50);
    expect(svg).toContain('width="100"');
    expect(svg).toContain('height="50"');
  });

  it("SVG のサイズが取得できなければ reject する", async () => {
    renderMock.mockResolvedValue(svgResult("<svg><g></g></svg>"));

    await expect(renderMermaidForCopy("graph TD; A-->B")).rejects.toThrow();
  });

  it("render が失敗しても htmlLabels: true へ戻す", async () => {
    renderMock.mockRejectedValueOnce(new Error("Parse error"));

    await expect(renderMermaidForCopy("broken")).rejects.toThrow("Parse error");

    const lastOptions = vi.mocked(mermaid.initialize).mock.calls.at(-1)?.[0];
    expect(lastOptions).toEqual(expect.objectContaining({ htmlLabels: true }));
  });
});

describe("renderMermaidError", () => {
  it("エラーメッセージを HTML エスケープして表示する", () => {
    expect(renderMermaidError(new Error('<img src=x onerror="alert(1)"> & more'))).toBe(
      '<div class="mermaid-preview-error">&lt;img src=x onerror="alert(1)"&gt; &amp; more</div>',
    );
  });

  it("Error 以外の値も文字列化する", () => {
    expect(renderMermaidError("syntax error")).toBe(
      '<div class="mermaid-preview-error">syntax error</div>',
    );
  });
});

describe("themeVariablesFromPalette / renderMermaidWithThemeVariables（HTML / PDF の書き出し）", () => {
  const palette = {
    "--vscode-editor-background": "#ffffff",
    "--vscode-editor-foreground": "#3b3b3b",
    "--vscode-editorWidget-background": "#f8f8f8",
    "--vscode-charts-blue": "#1a85ff",
  };

  it("画面の CSS 変数ではなく配色表から色を引き、フォールバック順も画面と同じにする", () => {
    document.documentElement.style.setProperty("--vscode-editorWidget-background", "rgb(37, 37, 38)");

    const variables = themeVariablesFromPalette(palette, false);

    expect(variables).toMatchObject({
      darkMode: false,
      background: "#ffffff",
      // textColor は charts-foreground → editor-foreground の順に探す
      textColor: "#3b3b3b",
      mainBkg: "#f8f8f8",
      pie1: "#1a85ff",
    });
    expect(themeVariablesFromPalette(palette, true).darkMode).toBe(true);
  });

  it("配色を差し替えて描画し、終わったら画面用の設定に戻す", async () => {
    renderMock.mockResolvedValue(svgResult('<svg id="x"></svg>'));
    const themeVariables = themeVariablesFromPalette(palette, false);

    const svg = await renderMermaidWithThemeVariables("graph TD", themeVariables);

    expect(svg).toContain('id="x"');
    const calls = vi.mocked(mermaid.initialize).mock.calls;
    expect(calls.at(-2)?.[0]).toMatchObject({ theme: "base", themeVariables, htmlLabels: true });
    expect(calls.at(-1)?.[0].themeVariables).not.toBe(themeVariables);
    expect(renderMock.mock.calls[0][0]).toMatch(/^mermaid-export-/);
  });
});
