/**
 * UI に埋め込むインライン SVG アイコン。
 *
 * 共通の約束事:
 *  - `fill="currentColor"` にして、置いた場所の文字色（＝テーマ）に追従させる。
 *  - Milkdown 標準のボタンと並べるものは、それらのアイコン
 *    （@milkdown/components の copy.ts / edit.ts / image.ts）と同じ流儀
 *    ——24x24 の viewBox、`path` に fill 属性を持たせない——に合わせる。
 *    fill を指定しないことで既存 CSS の
 *    `.tools-button-group button svg { fill: ... }` がそのまま効く。
 *  - 成否のフラッシュ表示のように、文字色に依らず色を保ちたいものだけ
 *    例外的に色を固定で埋め込む。
 */

/** 三本線（ハンバーガー）アイコン。右上の設定メニューを開くボタン。 */
export const hamburgerIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
    <path fill="currentColor" d="M2 3.5h12v1H2zM2 7.5h12v1H2zM2 11.5h12v1H2z"></path>
  </svg>
`;

/** 選択中の radio 項目に付くチェックマーク。 */
export const checkIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16">
    <path fill="currentColor" d="M6.5 11.5 3 8l1.06-1.06L6.5 9.38l5.44-5.44L13 5l-6.5 6.5Z"></path>
  </svg>
`;

/** action 項目の先頭に置くフォルダアイコン（画像の保存先フォルダ設定で使用）。 */
export const folderIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
    <path fill="currentColor" d="M3 5.5A1.5 1.5 0 0 1 4.5 4h4.379a1.5 1.5 0 0 1 1.06.44L11.5 6H19.5A1.5 1.5 0 0 1 21 7.5v11A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5v-13Z"></path>
  </svg>
`;

/** action 項目の先頭に置く書き出しアイコン（「HTML として書き出す」で使用）。 */
export const exportIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
    <path fill="currentColor" d="M11 3.5h2v9.59l3.3-3.3 1.4 1.42L12 16.9l-5.7-5.7 1.4-1.42 3.3 3.3V3.5ZM4 18h16v2.5H4V18Z"></path>
  </svg>
`;

/** スラッシュメニュー Advanced グループに追加する mermaid 項目のアイコン。 */
export const mermaidMenuIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path fill="currentColor" d="M22 11V3h-7v3H9V3H2v8h7V8h2v10h4v3h7v-8h-7v3h-2V8h2v3z"></path>
  </svg>
`;

/** スラッシュメニュー Advanced グループに追加する脚注項目のアイコン。 */
export const footnoteMenuIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path fill="none" stroke="currentColor" stroke-width="1.5" d="M4 4h13a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H4V4z"></path>
    <text x="7.5" y="15.5" font-size="10" fill="currentColor">1</text>
  </svg>
`;

/** スラッシュメニュー Advanced グループに追加するフロントマター項目のアイコン。 */
export const frontmatterMenuIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path fill="none" stroke="currentColor" stroke-width="1.5" d="M3.75 4.75h16.5v5.5H3.75z"></path>
    <path fill="currentColor" d="M5 13.5h14v1.5H5zM5 17h9v1.5H5z"></path>
  </svg>
`;

/** スラッシュメニューの「改ページ」のアイコン。 */
export const pageBreakMenuIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M6 2h12v7h-2V4H8v5H6V2zm0 20v-7h12v7h-2v-5H8v5H6zM2 11h4v2H2v-2zm6 0h3v2H8v-2zm5 0h3v2h-3v-2zm5 0h4v2h-4v-2z"></path>
  </svg>
`;

/** 数式の編集欄に追加する「数式を解除」ボタンのアイコン。ツールバーの Σ に斜線を引いたもの。 */
export const removeMathIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path fill="currentColor" d="M18 4H6v2l6.5 6L6 18v2h12v-3h-7l5-5-5-5h7V4z"></path>
    <path fill="none" stroke="currentColor" stroke-width="1.8" d="M3 3l18 18"></path>
  </svg>
`;

/** 選択ツールバーに追加する見出しボタン（H1〜H6）のアイコン。 */
export const headingIcon = (level: number): string => `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <text x="12" y="17.5" font-size="15" font-weight="600" text-anchor="middle">H${level}</text>
  </svg>
`;

/** mermaid ブロックのツールバーに追加する「画像としてコピー」ボタンのアイコン。 */
export const copyImageIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M19 5V19H5V5H19ZM19 3H5C3.9 3 3 3.9 3 5V19C3 20.1 3.9 21 5 21H19C20.1 21 21 20.1 21 19V5C21 3.9 20.1 3 19 3ZM14.14 11.86L11.14 15.73L9 13.14L6 17H18L14.14 11.86Z"></path>
  </svg>
`;

/** 画像コピー成功時に一時的に差し替えるチェックマークアイコン。 */
export const copyImageSuccessIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
    <path fill="#3fb950" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"></path>
  </svg>
`;

/** 画像コピー失敗時に一時的に差し替える×アイコン。 */
export const copyImageErrorIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
    <path fill="#f85149" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"></path>
  </svg>
`;

/** mermaid ブロックのツールバーに追加する「図を別タブで開く」ボタンのアイコン。 */
export const openInEditorIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"></path>
  </svg>
`;

/** mermaid プレビューパネルのコントロール: パンモード切替。 */
export const panModeIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
    <path fill="currentColor" d="M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z"></path>
  </svg>
`;

/** mermaid プレビューパネルのコントロール: 縮小。 */
export const zoomOutIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
    <path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zM7 9h5v1H7z"></path>
  </svg>
`;

/** mermaid プレビューパネルのコントロール: 拡大。 */
export const zoomInIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
    <path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zm2.5-4h-2v2H9v-2H7V9h2V7h1v2h2v1z"></path>
  </svg>
`;

/** mermaid プレビューパネルのコントロール: パンとズームのリセット（全体表示）。 */
export const resetPanZoomIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
    <path fill="currentColor" d="M5 15H3v4c0 1.1.9 2 2 2h4v-2H5v-4zM5 5h4V3H5c-1.1 0-2 .9-2 2v4h2V5zm14-2h-4v2h4v4h2V5c0-1.1-.9-2-2-2zm0 16h-4v2h4c1.1 0 2-.9 2-2v-4h-2v4z"></path>
  </svg>
`;
