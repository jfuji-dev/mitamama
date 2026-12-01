/**
 * Webview 用のスタイルシートをまとめて読み込む副作用モジュール。
 * import した CSS は esbuild が dist/webview.css として1枚に束ねる。
 *
 * Crepe の common/style.css は一括 import せず個別に読む。既定でオフの
 * top-bar / ai、未使用の diff の CSS は読み込まない（差分表示は styles/diff.css で
 * 独自に描く）。latex.css は katex.min.css を引き込むが、そちらのフォントは esbuild.js の
 * stripKatexFontFallbacks で woff2 のみに絞ってあるので、dataurl 埋め込みでも
 * 許容できるサイズに収まる。
 */
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/code-mirror.css";
import "@milkdown/crepe/theme/common/cursor.css";
import "@milkdown/crepe/theme/common/image-block.css";
import "@milkdown/crepe/theme/common/latex.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/toolbar.css";
import "@milkdown/crepe/theme/frame.css";

import "./theme.css";
import "./styles/github.css";
import "./styles/code-preview-block.css";
import "./styles/code-block-tools.css";
import "./styles/frontmatter.css";
import "./styles/image-block.css";
import "./styles/copy-feedback.css";
import "./styles/diff.css";
import "./styles/menu.css";
import "./styles/export-code.css";
import "./styles/page-break.css";
import "./styles/print.css";
