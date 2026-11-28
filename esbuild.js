const esbuild = require('esbuild');
const fs = require('fs');

/**
 * KaTeX の CSS（katex.min.css）は、グリフ用フォント 20 種を woff2/woff/ttf の
 * 3 形式ずつ @font-face で並べている。esbuild の dataurl ローダーでそのまま
 * 埋め込むと、ブラウザが実際には使わない woff/ttf のぶんまで base64 化されて
 * 素のフォントサイズ（約 1MB）の 1.4 倍近くまで webview.css が膨らむ。
 * VSCode の Webview は Chromium なので woff2 だけで確実に足りるため、
 * ここで woff/truetype の fallback src を取り除いてから渡す。
 */
const stripKatexFontFallbacks = {
  name: 'strip-katex-font-fallbacks',
  setup(build) {
    build.onLoad({ filter: /katex\.min\.css$/ }, async (args) => {
      const source = await fs.promises.readFile(args.path, 'utf8');
      const contents = source.replace(
        /url\(([^)]+?\.woff2)\)\s*format\("woff2"\),url\([^)]+?\.woff\)\s*format\("woff"\),url\([^)]+?\.ttf\)\s*format\("truetype"\)/g,
        'url($1) format("woff2")',
      );
      return { contents, loader: 'css' };
    });
  },
};

const watch = process.argv.includes('--watch');
// minify と sourcemap は watch ではなく --production で切り替える。
// F5 の preLaunchTask は一度だけの dev ビルドで、sourcemap が必要なため。
const production = process.argv.includes('--production');

/** 拡張本体と Webview で共通のオプション */
const common = {
  bundle: true,
  minify: production,
  sourcemap: !production,
  logLevel: 'info',
};

/** 拡張本体: VSCode の Node ホストで動くので cjs、vscode モジュールは外部 */
const extensionConfig = {
  ...common,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  external: ['vscode'],
};

/**
 * Webview: ブラウザ環境。トップレベル await を使うので esm。
 * フォントとアイコンは dataurl に埋め込み、localResourceRoots の対象外にする。
 * import した CSS は esbuild が dist/webview.css として自動で書き出す。
 *
 * splitting を有効にしているのは mermaid（動的 import）のため。mermaid 本体と
 * 図の種類ごとの内部モジュールを合わせるとかなりのサイズになるが、実際に
 * mermaid コードブロックが出てくるまで読み込む必要がない。splitting なしだと
 * esbuild が動的 import を静的にインライン化してしまい、mermaid を一切使わない
 * ファイルを開いただけでも全部読み込まれる。
 */
const webviewConfig = {
  ...common,
  // mermaidPreview は mermaid 図を別タブで開いたプレビューパネル（src/mermaidPreviewPanel.ts）用。
  // mermaid 本体のチャンクは splitting により webview 側と共有される。
  entryPoints: {
    webview: 'src/webview/main.ts',
    mermaidPreview: 'src/webview/mermaidPreview/main.ts',
  },
  outdir: 'dist',
  entryNames: '[name]',
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  plugins: [stripKatexFontFallbacks],
  loader: {
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
    '.eot': 'dataurl',
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
};

async function main() {
  if (!watch) {
    await Promise.all([
      esbuild.build(extensionConfig),
      esbuild.build(webviewConfig),
    ]);
    return;
  }

  const contexts = await Promise.all([
    esbuild.context(extensionConfig),
    esbuild.context(webviewConfig),
  ]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[watch] 監視中…');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
