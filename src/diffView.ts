import * as path from "path";
import * as vscode from "vscode";
import { getLfText } from "./documentText";
import type { ToWebview } from "./messages";

/**
 * 差分を 1 画面で表示するタブ（VSCode 標準の差分エディタのインライン表示に相当）。
 *
 * VSCode はカスタムエディタで開く設定のファイルの差分（ソース管理ビューで変更ファイルを
 * 選んだときなど）を、カスタムエディタを左右に 2 つ並べて表示する。この表示は
 * スクロールが連動せず、どこが変わったのかも示さない。そこで、並んだ 2 つのエディタが
 * 開かれたことを検出したら、その差分タブを閉じて、変更後の版に差分をハイライトした
 * 1 画面のタブ（このモジュールが開く Webview パネル）に差し替える。
 *
 * 拡張機能 API には「このカスタムエディタは差分の片側として開かれた」ことを知る手段が
 * 無いので、SideBySideDiffDetector が状況から判定する。
 */

export const DIFF_VIEW_TYPE = "mitamama.diff";

/** 差分の片側が開かれてから、もう片側を対として受け付けるまでの時間。 */
const PAIR_WINDOW_MS = 2000;

export interface DetectedDiff {
  /** 変更前（左側）の版。git の場合は `git:` スキームの読み取り専用の文書。 */
  original: vscode.TextDocument;
  /** 変更後（右側）の版。 */
  modified: vscode.TextDocument;
  viewColumn: vscode.ViewColumn;
  /** 左右に並べて表示している差分タブ。差し替えたあと閉じる。 */
  tab: vscode.Tab;
}

interface ResolvedEditor {
  document: vscode.TextDocument;
  panel: vscode.WebviewPanel;
  time: number;
}

/**
 * カスタムエディタが左右に並んだ差分として開かれたことを検出する。
 *
 * 次の条件がそろったとき、2 つのエディタを差分の左右とみなす。
 *  - 短い間隔で続けて開かれた
 *  - 同じエディタグループで、どちらも表示されている（通常のタブなら同じグループで
 *    同時に表示されるのは 1 つだけ）
 *  - 同じパスの別の文書（`git:` と `file:` のように、スキームやクエリだけが違う）
 *  - そのグループのアクティブなタブが、API に専用の型が無い（= カスタムエディタの差分）タブ
 */
export class SideBySideDiffDetector {
  private pending: ResolvedEditor[] = [];

  constructor(
    private readonly onDetected: (diff: DetectedDiff) => void,
    private readonly now: () => number = Date.now,
  ) {}

  track(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const time = this.now();
    this.pending = this.pending.filter((entry) => time - entry.time <= PAIR_WINDOW_MS);

    const partner = this.pending.find((entry) => isPair(entry, document, panel));
    if (!partner) {
      const entry: ResolvedEditor = { document, panel, time };
      this.pending.push(entry);
      // 破棄済みパネルのプロパティに触ると例外になるので、閉じたら候補から外す。
      panel.onDidDispose(() => {
        this.pending = this.pending.filter((other) => other !== entry);
      });
      return;
    }

    this.pending = this.pending.filter((entry) => entry !== partner);
    const [original, modified] = orderSides(partner.document, document);
    const viewColumn = panel.viewColumn!;
    void waitForDiffTab(viewColumn, modified.uri).then((tab) => {
      if (tab) {
        this.onDetected({ original, modified, viewColumn, tab });
      }
    });
  }
}

function isPair(entry: ResolvedEditor, document: vscode.TextDocument, panel: vscode.WebviewPanel): boolean {
  return (
    panel.viewColumn !== undefined &&
    entry.panel.viewColumn === panel.viewColumn &&
    entry.panel.visible &&
    panel.visible &&
    entry.document.uri.path === document.uri.path &&
    entry.document.uri.toString() !== document.uri.toString()
  );
}

/**
 * どちらが変更前（左側）かを決める。片方だけが書き込めないファイルシステム
 * （`git:` など）にあれば、それが変更前。どちらも同じなら、先に開かれた方を左とする
 * （VSCode は差分の左側から順にエディタを開く）。
 */
function orderSides(first: vscode.TextDocument, second: vscode.TextDocument): [vscode.TextDocument, vscode.TextDocument] {
  const firstReadonly = isReadonly(first.uri);
  const secondReadonly = isReadonly(second.uri);
  if (firstReadonly !== secondReadonly) {
    return firstReadonly ? [first, second] : [second, first];
  }
  return [first, second];
}

export function isReadonly(uri: vscode.Uri): boolean {
  return vscode.workspace.fs.isWritableFileSystem(uri.scheme) === false;
}

/**
 * カスタムエディタ同士の差分タブを探す。このタブは API 上 `input` が undefined になる
 * （テキストの差分なら TabInputTextDiff になるが、カスタムエディタ用の型は無い）。
 * タブの情報はエディタより少し遅れて届くことがあるので、見つからなければ少し待つ。
 */
function waitForDiffTab(viewColumn: vscode.ViewColumn, modified: vscode.Uri): Promise<vscode.Tab | undefined> {
  const found = findDiffTab(viewColumn, modified);
  if (found) {
    return Promise.resolve(found);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      subscription.dispose();
      resolve(undefined);
    }, PAIR_WINDOW_MS);
    const subscription = vscode.window.tabGroups.onDidChangeTabs(() => {
      const tab = findDiffTab(viewColumn, modified);
      if (tab) {
        clearTimeout(timer);
        subscription.dispose();
        resolve(tab);
      }
    });
  });
}

function findDiffTab(viewColumn: vscode.ViewColumn, modified: vscode.Uri): vscode.Tab | undefined {
  const name = path.posix.basename(modified.path);
  const group = vscode.window.tabGroups.all.find((candidate) => candidate.viewColumn === viewColumn);
  const candidates = group?.tabs.filter((tab) => tab.input === undefined && tab.label.includes(name)) ?? [];
  return candidates.find((tab) => tab.isActive) ?? candidates[0];
}

/**
 * Webview パネルと文書の同期を張る関数（WysiwygEditorProvider.attach）。
 * 差分タブも通常の WYSIWYG エディタと同じ Webview・同じ同期の仕組みを使う。
 */
export type AttachEditor = (
  panel: vscode.WebviewPanel,
  getDocument: () => vscode.TextDocument,
  options: { readOnly: boolean; onReady: () => void },
) => void;

interface DiffView {
  panel: vscode.WebviewPanel;
  originalUri: vscode.Uri;
  modifiedUri: vscode.Uri;
  baseText: string;
}

/** 1 画面の差分タブを開き、前後の変更への移動などのコマンドを受ける。 */
export class DiffViewManager implements vscode.Disposable {
  private readonly views = new Map<string, DiffView>();
  private activeView: DiffView | undefined;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly attach: AttachEditor) {
    // 変更前の版が開いたままなら（git の場合、ステージやコミットで中身が変わる）追従する。
    this.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        for (const view of this.views.values()) {
          if (event.document.uri.toString() === view.originalUri.toString()) {
            this.updateBase(view, getLfText(event.document));
          }
        }
      }),
    );
  }

  /** 左右に並んだ差分タブを、1 画面の差分タブに差し替える。 */
  async open(diff: DetectedDiff): Promise<void> {
    const key = `${diff.original.uri.toString()}|${diff.modified.uri.toString()}`;
    const baseText = getLfText(diff.original);
    const existing = this.views.get(key);
    if (existing) {
      existing.panel.reveal(diff.viewColumn);
      this.updateBase(existing, baseText);
    } else {
      this.create(key, diff, baseText);
    }
    // 先に閉じると、グループに他のタブが無い場合にグループごと閉じて列がずれるので、
    // 新しいタブを開いてから閉じる。
    try {
      await vscode.window.tabGroups.close(diff.tab, true);
    } catch {
      // すでに閉じられているなど。差し替え自体は済んでいるので無視する。
    }
  }

  /** アクティブな差分タブで前/次の変更箇所へ移動する。 */
  navigate(direction: "next" | "previous"): void {
    if (this.activeView) {
      post(this.activeView.panel, { type: "navigateDiff", direction });
    }
  }

  /** アクティブな差分タブの変更後のファイルを、通常のエディタで開く。 */
  async openFile(): Promise<void> {
    if (this.activeView) {
      await vscode.commands.executeCommand("vscode.open", this.activeView.modifiedUri);
    }
  }

  dispose(): void {
    for (const view of [...this.views.values()]) {
      view.panel.dispose();
    }
    this.views.clear();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  private create(key: string, diff: DetectedDiff, baseText: string): void {
    // タブ名は差し替え前の差分タブと同じにする（git なら "readme.md (Working Tree)" など）。
    const panel = vscode.window.createWebviewPanel(DIFF_VIEW_TYPE, diff.tab.label, diff.viewColumn, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    const view: DiffView = {
      panel,
      originalUri: diff.original.uri,
      modifiedUri: diff.modified.uri,
      baseText,
    };
    this.views.set(key, view);
    this.activeView = view;

    let modified = diff.modified;
    const modifiedKey = diff.modified.uri.toString();
    const readOnly = isReadonly(diff.modified.uri);
    this.attach(
      panel,
      () => {
        // 差分タブは文書を開いたままにしておく仕組みを持たないため、VSCode が文書を
        // 閉じて開き直すことがある。常に今開いているものを使う。
        modified = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === modifiedKey) ?? modified;
        return modified;
      },
      {
        readOnly,
        onReady: () => {
          if (readOnly) {
            post(panel, { type: "setReadonly", readonly: true });
          }
          post(panel, { type: "setDiffBase", text: view.baseText });
        },
      },
    );

    panel.onDidChangeViewState(() => {
      if (panel.active) {
        this.activeView = view;
      }
      if (panel.visible) {
        void this.reloadBase(view);
      }
    });
    panel.onDidDispose(() => {
      if (this.views.get(key) === view) {
        this.views.delete(key);
      }
      if (this.activeView === view) {
        this.activeView = undefined;
      }
    });
  }

  /** タブに戻ってきたとき、変更前の版を読み直す（コミットやステージで変わっている場合がある）。 */
  private async reloadBase(view: DiffView): Promise<void> {
    try {
      const document = await vscode.workspace.openTextDocument(view.originalUri);
      this.updateBase(view, getLfText(document));
    } catch {
      // 読めなくなった（ファイルが消えたなど）場合は、最後に読めた内容のまま表示する。
    }
  }

  private updateBase(view: DiffView, text: string): void {
    if (text === view.baseText) {
      return;
    }
    view.baseText = text;
    post(view.panel, { type: "setDiffBase", text });
  }
}

function post(panel: vscode.WebviewPanel, message: ToWebview): void {
  void panel.webview.postMessage(message);
}
