/** コピー・切り取り・貼り付け・全選択のキー（Cmd / Ctrl と一緒に押す）。 */
const EDIT_SHORTCUT_KEYS = new Set(["c", "x", "v", "a"]);

/**
 * リンクの URL 入力欄で、Cmd/Ctrl+C などを使えるようにする。
 *
 * VSCode は Webview の window まで届いた keydown を受け取り、コピーや貼り付けを実行する
 * （ブラウザ本来の動作は止めてある）。ところが Crepe のリンクの入力欄は keydown を
 * stopPropagation で止めるので、VSCode に届かず何も起きない。
 *
 * 入力欄より先（キャプチャ段階）に見て、対象のキーのときだけ stopPropagation を無効にする。
 * 入力欄は本文（ProseMirror）の外にあるので、window まで届いても本文のキー操作とは混ざらない。
 */
export function enableLinkInputShortcuts(root: HTMLElement): void {
  root.addEventListener(
    "keydown",
    (event) => {
      const inLinkInput = event.target instanceof Element && event.target.closest(".milkdown-link-edit");
      if (inLinkInput && (event.metaKey || event.ctrlKey) && EDIT_SHORTCUT_KEYS.has(event.key.toLowerCase())) {
        event.stopPropagation = () => {};
      }
    },
    true,
  );
}
