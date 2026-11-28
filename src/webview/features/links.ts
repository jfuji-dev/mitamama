/**
 * 本文とリンクのツールチップにあるリンクを開く。
 *
 * VSCode の Webview はリンクのクリックを自分で拾うが、相対パスを `<base href>`
 * （画像解決用の Webview URI）に対して解決してしまうため、他の .md ファイルなどは
 * 開けない。そこでクリックを VSCode より先（window のキャプチャ段階）に横取りし、
 * 書かれたままの href を拡張機能ホストに渡して解決してもらう。
 */

/**
 * リンクのクリックを横取りする。
 *
 * 編集できる本文の中では、Word と同じく Cmd/Ctrl+クリックで開き、ただのクリックは
 * カーソル移動にする。ツールチップや読み取り専用の本文はクリックだけで開く。
 * 文書内の見出しへのリンク（`#...`）はその場でスクロールする。
 *
 * 脚注のリンクは features/footnote.ts が扱うので触らない。
 */
export function enableLinkOpening(onOpen: (href: string) => void): void {
  window.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest("a[href]");
      if (!link || link.matches("[data-footnote-ref], [data-footnote-backref]")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      const editable = link.closest('[contenteditable="true"]') !== null;
      if (editable && !event.metaKey && !event.ctrlKey) {
        return;
      }
      const href = link.getAttribute("href");
      if (!href) {
        return;
      }
      if (href.startsWith("#")) {
        findHeading(href.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      onOpen(href);
    },
    true,
  );
}

/**
 * `#` 以降の文字列に対応する見出しを探す。Milkdown が付ける id（記号を残す）と、
 * GitHub 形式のアンカー（記号を落とす）のどちらで書かれていても見つける。
 */
export function findHeading(fragment: string): HTMLElement | undefined {
  const wanted = safeDecode(fragment).toLowerCase();
  const headings = [...document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")];
  return (
    headings.find((heading) => heading.id === wanted) ??
    headings.find((heading) => githubSlug(heading.textContent ?? "") === wanted)
  );
}

function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
