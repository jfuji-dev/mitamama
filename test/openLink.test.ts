import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type * as vscode from "vscode";
import { openLink } from "../src/openLink";
import { __fileUri, __reset, commands, env, window, workspace, Uri } from "./mocks/vscode";

let dir: string;
let documentUri: vscode.Uri;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "open-link-"));
  await fs.mkdir(path.join(dir, "docs"));
  for (const file of ["README.md", "docs/使い 方.md", "docs/a.png"]) {
    await fs.writeFile(path.join(dir, file), "");
  }
  documentUri = __fileUri(path.join(dir, "README.md"));
});

afterAll(() => fs.rm(dir, { recursive: true, force: true }));

beforeEach(__reset);

const open = (href: string, from = documentUri) => openLink(href, from, { markdownViewType: "view" });

const opened = () =>
  commands.executeCommand.mock.calls.map(([command, uri, viewType]) => [command, (uri as Uri).path, viewType]);

describe("openLink", () => {
  it("相対パスの Markdown は、見出し指定を除いて WYSIWYG エディタで開く", async () => {
    await open("docs/%E4%BD%BF%E3%81%84%20%E6%96%B9.md#section");

    expect(opened()).toEqual([["vscode.openWith", Uri.file(path.join(dir, "docs/使い 方.md")).path, "view"]]);
  });

  it("Markdown 以外は既定の方法で開く", async () => {
    await open("./docs/a.png");

    expect(opened()).toEqual([["vscode.open", Uri.file(path.join(dir, "docs/a.png")).path, undefined]]);
  });

  it("/ で始まるパスはワークスペースのルートから解決する", async () => {
    workspace.getWorkspaceFolder.mockReturnValueOnce({ uri: Uri.file(dir) });

    await open("/README.md", __fileUri(path.join(dir, "docs/使い 方.md")));

    expect(opened()).toEqual([["vscode.openWith", Uri.file(path.join(dir, "README.md")).path, "view"]]);
  });

  it("存在しないファイルは警告するだけ", async () => {
    await open("missing.md");

    expect(window.showWarningMessage).toHaveBeenCalledOnce();
    expect(commands.executeCommand).not.toHaveBeenCalled();
  });

  it.each(["https://example.com/", "mailto:a@example.com"])("%s は外部で開く", async (href) => {
    await open(href);

    expect(env.openExternal).toHaveBeenCalledOnce();
  });

  it.each(["command:workbench.action.quit", "javascript:alert(1)"])("%s は開かない", async (href) => {
    await open(href);

    expect(env.openExternal).not.toHaveBeenCalled();
    expect(commands.executeCommand).not.toHaveBeenCalled();
    expect(window.showWarningMessage).toHaveBeenCalledOnce();
  });
});
