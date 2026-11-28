# 開発

```bash
npm install
npm run watch     # esbuild の監視ビルド
```

VSCode でこのフォルダを開いて **F5**（ビルド後に拡張機能ホストが起動する）。

このリポジトリのファイルで確認する場合は、「実行とデバッグ」ビューで
**拡張機能を実行（このリポジトリ）** を選んでから F5 を押す。

```bash
npm run build      # 開発ビルド
npm run typecheck  # 型チェック
npm test           # ユニットテスト（Vitest）
npm run package    # .vsix を生成
```
