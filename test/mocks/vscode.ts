import * as fs from "node:fs/promises";
import * as path from "node:path";
import { vi } from "vitest";

/**
 * テスト用の `vscode` モジュールの最小実装（vitest.config.mts でエイリアスする）。
 *
 * テスト対象が実際に触る API だけを持つ。`workspace.fs` は実ファイルシステムに
 * 委譲するので、画像保存などは一時ディレクトリで実ファイルとして検証できる。
 * 設定値やテーマなど、テストから操作したい状態は末尾の `__` 付きヘルパで変える。
 */

type Listener<T> = (event: T) => unknown;

class Emitter<T> {
  private listeners = new Set<Listener<T>>();

  readonly event = (listener: Listener<T>) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };

  fire(event: T): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

/**
 * 本物の `vscode.Uri` と同じく、`path` は OS によらず `/` 区切り、
 * `fsPath` だけが実行環境の表記になる。
 *
 *   Uri.file("/ext")            … path "/ext"、fsPath は POSIX で "/ext"・Windows で "\\ext"
 *   Uri.file("C:\\Users\\tmp")  … path "/C:/Users/tmp"、fsPath は Windows で "C:\\Users\\tmp"
 *
 * 架空のパスで組み立てた結果を検証するテストは `path` を比べれば OS に依存しない。
 * `fsPath` は `workspace.fs` の実ファイル操作など、実パスが要る所で使う。
 */
export class Uri {
  private constructor(
    readonly path: string,
    readonly scheme = "file",
    readonly query = "",
  ) {}

  static file(fsPath: string): Uri {
    let posixPath = fsPath.replace(/\\/g, "/");
    if (/^[a-zA-Z]:/.test(posixPath)) {
      posixPath = `/${posixPath}`;
    }
    return new Uri(posixPath);
  }

  /** `file` 以外のスキーム（`git:` など）の Uri。git 拡張と同じく path はファイルのパスのまま。 */
  static from(components: { scheme: string; path: string; query?: string }): Uri {
    return new Uri(components.path, components.scheme, components.query ?? "");
  }

  static parse(value: string): Uri {
    const [, scheme, rest] = /^([^:]+):(.*)$/.exec(value)!;
    return new Uri(rest, scheme);
  }

  static joinPath(base: Uri, ...segments: string[]): Uri {
    return new Uri(path.posix.join(base.path, ...segments), base.scheme, base.query);
  }

  with(change: { scheme?: string; path?: string; query?: string }): Uri {
    return new Uri(change.path ?? this.path, change.scheme ?? this.scheme, change.query ?? this.query);
  }

  get fsPath(): string {
    const withoutDriveSlash = /^\/[a-zA-Z]:/.test(this.path) ? this.path.slice(1) : this.path;
    return process.platform === "win32" ? withoutDriveSlash.replace(/\//g, "\\") : withoutDriveSlash;
  }

  toString(): string {
    const authority = this.scheme === "file" ? "//" : "";
    return `${this.scheme}:${authority}${this.path}${this.query ? `?${this.query}` : ""}`;
  }
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

export class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}

export class WorkspaceEdit {
  readonly replacements: { uri: Uri; range: Range; text: string }[] = [];

  replace(uri: Uri, range: Range, text: string): void {
    this.replacements.push({ uri, range, text });
  }
}

export enum ConfigurationTarget {
  Global = 1,
  Workspace = 2,
  WorkspaceFolder = 3,
}

export enum ColorThemeKind {
  Light = 1,
  Dark = 2,
  HighContrast = 3,
  HighContrastLight = 4,
}

export enum ProgressLocation {
  SourceControl = 1,
  Window = 10,
  Notification = 15,
}

export enum ViewColumn {
  Active = -1,
  Beside = -2,
  One = 1,
}

/** `window.createWebviewPanel` が返す WebviewPanel の代わり。テストから状態やイベントを操作できる。 */
export class FakeWebviewPanel {
  readonly posted: unknown[] = [];
  readonly reveal = vi.fn();
  active = true;
  visible = true;
  disposed = false;
  private readonly disposeEmitter = new Emitter<void>();
  private readonly viewStateEmitter = new Emitter<{ webviewPanel: FakeWebviewPanel }>();

  readonly webview = {
    options: {} as unknown,
    html: "",
    cspSource: "https://webview.test",
    asWebviewUri: (uri: Uri) => uri,
    postMessage: vi.fn(async (message: unknown) => {
      this.posted.push(message);
      return true;
    }),
  };

  constructor(
    readonly viewType: string,
    public title: string,
    readonly viewColumn: ViewColumn,
    readonly options: unknown,
  ) {}

  readonly onDidDispose = this.disposeEmitter.event;
  readonly onDidChangeViewState = this.viewStateEmitter.event;

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeEmitter.fire();
  }

  /** アクティブ状態の変化（タブの切り替え）を模す。 */
  setActive(active: boolean): void {
    this.active = active;
    this.visible = active;
    this.viewStateEmitter.fire({ webviewPanel: this });
  }
}

const createdPanels: FakeWebviewPanel[] = [];

/** `window.tabGroups` のタブの代わり。`input` が undefined のものはカスタムエディタの差分タブを表す。 */
export interface FakeTab {
  label: string;
  input: unknown;
  isActive: boolean;
}

interface FakeTabGroup {
  viewColumn: ViewColumn;
  tabs: FakeTab[];
}

const tabGroupList: FakeTabGroup[] = [];
const tabsEmitter = new Emitter<unknown>();
const readonlySchemes = new Set<string>(["git"]);
const openDocuments: { uri: Uri; getText(): string }[] = [];

const configValues = new Map<string, unknown>();
const configurationEmitter = new Emitter<{ affectsConfiguration(section: string): boolean }>();
const textDocumentEmitter = new Emitter<{ document: { uri: Uri } }>();
const colorThemeEmitter = new Emitter<unknown>();

export const workspace = {
  getConfiguration: vi.fn((section: string, _scope?: Uri) => ({
    get: <T>(key: string, defaultValue: T): T =>
      configValues.has(`${section}.${key}`) ? (configValues.get(`${section}.${key}`) as T) : defaultValue,
    update: vi.fn(async (key: string, value: unknown, _target?: ConfigurationTarget) => {
      configValues.set(`${section}.${key}`, value);
    }),
  })),
  fs: {
    createDirectory: vi.fn(async (uri: Uri) => {
      await fs.mkdir(uri.fsPath, { recursive: true });
    }),
    writeFile: vi.fn(async (uri: Uri, content: Uint8Array) => {
      await fs.writeFile(uri.fsPath, content);
    }),
    stat: vi.fn(async (uri: Uri) => fs.stat(uri.fsPath)),
    readFile: vi.fn(async (uri: Uri) => new Uint8Array(await fs.readFile(uri.fsPath))),
    isWritableFileSystem: (scheme: string): boolean | undefined => !readonlySchemes.has(scheme),
  },
  textDocuments: openDocuments,
  openTextDocument: vi.fn(async (uri: Uri) => {
    const document = openDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (!document) {
      throw new Error(`not found: ${uri.toString()}`);
    }
    return document;
  }),
  applyEdit: vi.fn(async (_edit: WorkspaceEdit) => true),
  getWorkspaceFolder: vi.fn((_uri: Uri): { uri: Uri } | undefined => undefined),
  onDidChangeConfiguration: configurationEmitter.event,
  onDidChangeTextDocument: textDocumentEmitter.event,
};

export const window = {
  activeColorTheme: { kind: ColorThemeKind.Dark as ColorThemeKind },
  onDidChangeActiveColorTheme: colorThemeEmitter.event,
  showErrorMessage: vi.fn(async (_message: string) => undefined),
  showWarningMessage: vi.fn(async (_message: string) => undefined),
  showInputBox: vi.fn(async (_options: unknown): Promise<string | undefined> => undefined),
  showInformationMessage: vi.fn(async (_message: string, ..._items: string[]): Promise<string | undefined> => undefined),
  showSaveDialog: vi.fn(async (_options: unknown): Promise<Uri | undefined> => undefined),
  withProgress: vi.fn(<T>(_options: unknown, task: () => Promise<T>): Promise<T> => task()),
  createWebviewPanel: vi.fn((viewType: string, title: string, viewColumn: ViewColumn, options: unknown) => {
    const panel = new FakeWebviewPanel(viewType, title, viewColumn, options);
    createdPanels.push(panel);
    return panel;
  }),
  tabGroups: {
    get all() {
      return tabGroupList;
    },
    onDidChangeTabs: tabsEmitter.event,
    close: vi.fn(async (tab: FakeTab, _preserveFocus?: boolean) => {
      for (const group of tabGroupList) {
        group.tabs = group.tabs.filter((other) => other !== tab);
      }
      return true;
    }),
  },
};

/** 翻訳なし（英語）の状態を再現する。`{0}` などの差し込みだけ行う。 */
export const l10n = {
  bundle: undefined as Record<string, string> | undefined,
  t: (message: string, ...args: unknown[]) =>
    message.replace(/\{(\d+)\}/g, (match, index: string) => {
      const value = args[Number(index)];
      return value === undefined ? match : String(value);
    }),
};

export const env = {
  language: "en",
  openExternal: vi.fn(async (_uri: Uri) => true),
};

export const commands = {
  executeCommand: vi.fn(async (_command: string, ..._args: unknown[]) => undefined),
};

/** 指定した列のタブグループにタブを追加し、タブ変更イベントを発火する。 */
export function __addTab(viewColumn: ViewColumn, tab: FakeTab): FakeTab {
  let group = tabGroupList.find((candidate) => candidate.viewColumn === viewColumn);
  if (!group) {
    group = { viewColumn, tabs: [] };
    tabGroupList.push(group);
  }
  group.tabs.push(tab);
  tabsEmitter.fire({});
  return tab;
}

/** `workspace.textDocuments` / `openTextDocument` から見える文書を登録する。 */
export function __openDocument(document: { uri: Uri; getText(): string }): void {
  openDocuments.push(document);
}

/** `window.createWebviewPanel` で作られたパネルの一覧（作成順）。 */
export function __createdPanels(): FakeWebviewPanel[] {
  return createdPanels;
}

/** テスト対象の関数へ渡すための、本物の `vscode.Uri` 型としての file Uri。 */
export function __fileUri(fsPath: string): import("vscode").Uri {
  return Uri.file(fsPath) as unknown as import("vscode").Uri;
}

/** `section.key` 形式で設定値を差し込む。 */
export function __setConfig(key: string, value: unknown): void {
  configValues.set(key, value);
}

export function __getConfig(key: string): unknown {
  return configValues.get(key);
}

/** 設定変更イベントを発火する。`changedKeys` のいずれかで始まるセクションが影響ありと判定される。 */
export function __fireConfigurationChange(...changedKeys: string[]): void {
  configurationEmitter.fire({
    affectsConfiguration: (section) => changedKeys.some((key) => key.startsWith(section)),
  });
}

export function __fireTextDocumentChange(document: { uri: Uri }): void {
  textDocumentEmitter.fire({ document });
}

export function __setColorTheme(kind: ColorThemeKind): void {
  window.activeColorTheme.kind = kind;
  colorThemeEmitter.fire(window.activeColorTheme);
}

/** テスト間で状態が漏れないよう、設定値・リスナー・モックの呼び出し履歴を初期化する。 */
export function __reset(): void {
  configValues.clear();
  configurationEmitter.clear();
  textDocumentEmitter.clear();
  colorThemeEmitter.clear();
  window.activeColorTheme.kind = ColorThemeKind.Dark;
  createdPanels.length = 0;
  tabGroupList.length = 0;
  tabsEmitter.clear();
  openDocuments.length = 0;
  vi.clearAllMocks();
}
