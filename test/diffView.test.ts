import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { DIFF_VIEW_TYPE, DiffViewManager, SideBySideDiffDetector, type DetectedDiff } from "../src/diffView";
import {
  __addTab,
  __createdPanels,
  __fireTextDocumentChange,
  __openDocument,
  __reset,
  commands,
  FakeWebviewPanel,
  Uri,
  ViewColumn,
  window,
  type FakeTab,
} from "./mocks/vscode";

const FILE_PATH = "/workspace/docs/readme.md";

function createDocument(uri: Uri, text: string) {
  let current = text;
  return {
    uri,
    getText: () => current,
    setText(next: string) {
      current = next;
      __fireTextDocumentChange(this);
    },
  };
}

const fileUri = () => Uri.file(FILE_PATH);
const gitUri = (ref = "~") => Uri.from({ scheme: "git", path: FILE_PATH, query: JSON.stringify({ path: FILE_PATH, ref }) });

function createPanel(viewColumn = ViewColumn.One): FakeWebviewPanel {
  return new FakeWebviewPanel("mitamama.editor", "readme.md", viewColumn, {});
}

function addDiffTab(viewColumn = ViewColumn.One, label = "readme.md (Working Tree)"): FakeTab {
  return __addTab(viewColumn, { label, input: undefined, isActive: true });
}

/** track() の後、タブ探し（Promise）の完了を待つ。 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  __reset();
});

describe("SideBySideDiffDetector", () => {
  let now = 0;
  let detected: DetectedDiff[];
  let detector: SideBySideDiffDetector;

  beforeEach(() => {
    now = 1000;
    detected = [];
    detector = new SideBySideDiffDetector((diff) => detected.push(diff), () => now);
  });

  const track = (document: ReturnType<typeof createDocument>, panel: FakeWebviewPanel) =>
    detector.track(document as unknown as vscode.TextDocument, panel as unknown as vscode.WebviewPanel);

  it("同じグループに並んで開かれた git の版と作業ツリーの版を差分として検出する", async () => {
    const tab = addDiffTab();
    const original = createDocument(gitUri(), "old");
    const modified = createDocument(fileUri(), "new");
    track(original, createPanel());
    track(modified, createPanel());
    await flush();

    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ original, modified, viewColumn: ViewColumn.One, tab });
  });

  it("開かれた順序によらず、書き込めない方（git:）を変更前とする", async () => {
    addDiffTab();
    const original = createDocument(gitUri(), "old");
    const modified = createDocument(fileUri(), "new");
    track(modified, createPanel());
    track(original, createPanel());
    await flush();

    expect(detected[0]).toMatchObject({ original, modified });
  });

  it("どちらも書き込めない（ステージ済みの差分）なら先に開かれた方を変更前とする", async () => {
    addDiffTab(ViewColumn.One, "readme.md (Index)");
    const head = createDocument(gitUri("HEAD"), "old");
    const index = createDocument(gitUri("~"), "new");
    track(head, createPanel());
    track(index, createPanel());
    await flush();

    expect(detected[0]).toMatchObject({ original: head, modified: index });
  });

  it("別のグループで開かれたものは差分とみなさない", async () => {
    addDiffTab();
    track(createDocument(gitUri(), "old"), createPanel(ViewColumn.One));
    track(createDocument(fileUri(), "new"), createPanel(2 as ViewColumn));
    await flush();

    expect(detected).toEqual([]);
  });

  it("片方が表示されていない（同じグループの裏のタブ）なら差分とみなさない", async () => {
    addDiffTab();
    const hidden = createPanel();
    hidden.visible = false;
    track(createDocument(gitUri(), "old"), hidden);
    track(createDocument(fileUri(), "new"), createPanel());
    await flush();

    expect(detected).toEqual([]);
  });

  it("パスが違うファイルは差分とみなさない", async () => {
    addDiffTab();
    track(createDocument(gitUri(), "old"), createPanel());
    track(createDocument(Uri.file("/workspace/other.md"), "new"), createPanel());
    await flush();

    expect(detected).toEqual([]);
  });

  it("時間を置いて開かれたものは差分とみなさない", async () => {
    addDiffTab();
    track(createDocument(gitUri(), "old"), createPanel());
    now += 5000;
    track(createDocument(fileUri(), "new"), createPanel());
    await flush();

    expect(detected).toEqual([]);
  });

  it("閉じられたパネルは候補から外す", async () => {
    addDiffTab();
    const first = createPanel();
    track(createDocument(gitUri(), "old"), first);
    first.dispose();
    track(createDocument(fileUri(), "new"), createPanel());
    await flush();

    expect(detected).toEqual([]);
  });

  describe("差分タブの確認", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("タブの情報が後から届いた場合も検出する", async () => {
      track(createDocument(gitUri(), "old"), createPanel());
      track(createDocument(fileUri(), "new"), createPanel());
      const tab = addDiffTab();
      await vi.advanceTimersByTimeAsync(0);

      expect(detected).toHaveLength(1);
      expect(detected[0].tab).toBe(tab);
    });

    it("カスタムエディタの差分タブが見つからなければ差分とみなさない", async () => {
      __addTab(ViewColumn.One, { label: "readme.md", input: { uri: fileUri() }, isActive: true });
      track(createDocument(gitUri(), "old"), createPanel());
      track(createDocument(fileUri(), "new"), createPanel());
      await vi.advanceTimersByTimeAsync(5000);

      expect(detected).toEqual([]);
    });
  });
});

describe("DiffViewManager", () => {
  function setup() {
    const attach = vi.fn();
    const manager = new DiffViewManager(attach);
    const original = createDocument(gitUri(), "# Title\r\n\r\nold\r\n");
    const modified = createDocument(fileUri(), "# Title\n\nnew\n");
    __openDocument(original);
    __openDocument(modified);
    const diff = (): DetectedDiff =>
      ({
        original,
        modified,
        viewColumn: ViewColumn.One,
        tab: addDiffTab(),
      }) as unknown as DetectedDiff;
    return { attach, manager, original, modified, diff };
  }

  /** attach に渡された onReady を呼び、Webview の準備完了を模す。 */
  function ready(attach: ReturnType<typeof vi.fn>, call = 0) {
    const options = attach.mock.calls[call][2] as { onReady: () => void };
    options.onReady();
  }

  it("差分タブのタイトルで 1 画面の差分タブを開き、元の差分タブを閉じる", async () => {
    const { attach, manager, modified, diff } = setup();
    const detected = diff();
    await manager.open(detected);

    const [panel] = __createdPanels();
    expect(panel.viewType).toBe(DIFF_VIEW_TYPE);
    expect(panel.title).toBe("readme.md (Working Tree)");
    expect(panel.viewColumn).toBe(ViewColumn.One);
    expect(window.tabGroups.close).toHaveBeenCalledWith(detected.tab, true);

    expect(attach).toHaveBeenCalledTimes(1);
    const [attachedPanel, getDocument, options] = attach.mock.calls[0];
    expect(attachedPanel).toBe(panel);
    expect(getDocument()).toBe(modified);
    expect(options).toMatchObject({ readOnly: false });
  });

  it("Webview の準備ができたら変更前の版（LF に揃えたもの）を渡す", async () => {
    const { attach, manager, diff } = setup();
    await manager.open(diff());
    ready(attach);

    expect(__createdPanels()[0].posted).toEqual([{ type: "setDiffBase", text: "# Title\n\nold\n" }]);
  });

  it("変更後の版が書き込めない（ステージ済みの差分）なら読み取り専用にする", async () => {
    const { attach, manager, original } = setup();
    const staged = createDocument(gitUri("~"), "new");
    const head = { ...original, uri: gitUri("HEAD") };
    await manager.open({ original: head, modified: staged, viewColumn: ViewColumn.One, tab: addDiffTab() } as unknown as DetectedDiff);
    ready(attach);

    expect(attach.mock.calls[0][2]).toMatchObject({ readOnly: true });
    expect(__createdPanels()[0].posted).toContainEqual({ type: "setReadonly", readonly: true });
  });

  it("同じ差分をもう一度開いたら既存のタブを前面に出す", async () => {
    const { manager, diff } = setup();
    await manager.open(diff());
    await manager.open(diff());

    expect(__createdPanels()).toHaveLength(1);
    expect(__createdPanels()[0].reveal).toHaveBeenCalledWith(ViewColumn.One);
    expect(window.tabGroups.close).toHaveBeenCalledTimes(2);
  });

  it("変更前の版が変わったら差分の比較元を更新する", async () => {
    const { attach, manager, original, diff } = setup();
    await manager.open(diff());
    ready(attach);
    const panel = __createdPanels()[0];
    panel.posted.length = 0;

    original.setText("# Title\n\nnew\n");
    expect(panel.posted).toEqual([{ type: "setDiffBase", text: "# Title\n\nnew\n" }]);

    // 内容が同じなら送り直さない。
    original.setText("# Title\n\nnew\n");
    expect(panel.posted).toHaveLength(1);
  });

  it("前後の変更への移動とファイルを開く操作はアクティブな差分タブに向ける", async () => {
    const { manager, modified, diff } = setup();
    await manager.open(diff());
    const panel = __createdPanels()[0];

    manager.navigate("next");
    manager.navigate("previous");
    expect(panel.posted).toEqual([
      { type: "navigateDiff", direction: "next" },
      { type: "navigateDiff", direction: "previous" },
    ]);

    await manager.openFile();
    expect(commands.executeCommand).toHaveBeenCalledWith("vscode.open", modified.uri);
  });

  it("タブを閉じたら移動の操作は何もしない", async () => {
    const { manager, diff } = setup();
    await manager.open(diff());
    const panel = __createdPanels()[0];
    panel.dispose();

    manager.navigate("next");
    await manager.openFile();
    expect(panel.posted).toEqual([]);
    expect(commands.executeCommand).not.toHaveBeenCalled();
  });
});
