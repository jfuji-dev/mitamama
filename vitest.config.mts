import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * `vscode` モジュールは拡張機能ホストが実行時に注入するもので、npm には
 * 型定義（@types/vscode）しか存在しない。テストでは最小限のモックに差し替える。
 *
 * Webview 側のテストはファイル先頭の `// @vitest-environment jsdom` で
 * DOM 環境に切り替える。
 */
export default defineConfig({
  resolve: {
    alias: {
      vscode: fileURLToPath(new URL("./test/mocks/vscode.ts", import.meta.url)),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
