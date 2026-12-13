import { t } from "../l10n";

/** 枠に出す文言を持たせる属性。表示は styles/image-block.css の疑似要素が行う。 */
export const IMAGE_ERROR_ATTRIBUTE = "data-image-error";

/** data: URL のような長い src で枠が埋まらないようにする上限。 */
const MAX_SRC_LENGTH = 200;

/**
 * 読み込めなかった画像の位置に、その旨とパスを表示する。
 *
 * Crepe は単独行の画像の alt にキャプションを入れるため、キャプションが無いと
 * alt="" になり、ブラウザは読み込めない画像を何も描かない（パスの書き間違いに
 * 気づけない。#37）。
 *
 * Crepe の onImageLoadError は単独行の画像にしか無いので使わず、error / load を
 * まとめて拾う。どちらもバブリングしないため、キャプチャで受ける。
 *
 * 文言は画像を囲む要素の属性に持たせる。画像のノードビューは中身を ProseMirror に
 * 管理させていないので、属性を足しても本文の変更にはならない。
 */
export function enableImageErrorNotice(root: HTMLElement): void {
  root.addEventListener(
    "error",
    (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) {
        return;
      }
      // ブラウザが解決した絶対 URL（image.src）ではなく、Markdown に書かれたままのパスを見せる。
      const src = image.getAttribute("src") ?? "";
      const shown = src.length > MAX_SRC_LENGTH ? `${src.slice(0, MAX_SRC_LENGTH)}…` : src;
      imageFrame(image)?.setAttribute(IMAGE_ERROR_ATTRIBUTE, t("Cannot load image: {0}", shown));
    },
    true,
  );
  // パスを直して読み込めたら元に戻す。
  root.addEventListener(
    "load",
    (event) => {
      if (event.target instanceof HTMLImageElement) {
        imageFrame(event.target)?.removeAttribute(IMAGE_ERROR_ATTRIBUTE);
      }
    },
    true,
  );
}

/** 画像を囲む Crepe の要素（単独行の画像の枠、または文中の画像のノードビュー）。 */
function imageFrame(image: HTMLImageElement): Element | null {
  return image.closest(".milkdown-image-block > .image-wrapper, .milkdown-image-inline");
}
