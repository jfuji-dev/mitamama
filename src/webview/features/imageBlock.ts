import { IMAGE_DATA_TYPE, imageBlockSchema } from "@milkdown/kit/component/image-block";

/**
 * Milkdown 標準の image-block ノードは alt 属性自体を持たず、alt スロットを
 * リサイズ比率（"1.00" など）の保存場所として使う。そのため素のままだと、
 * 画像を直接編集していなくても、ファイル内のどこかを編集して保存するたびに
 * 全ての独立行画像の alt テキストが比率の数値で上書きされてしまう。
 *
 * ここでは alt 属性を追加し、parseMarkdown/toMarkdown を上書きして本来の
 * alt テキストがそのまま往復するようにする。トレードオフとして、リサイズ
 * 比率はもう Markdown に保存しない（ノードビューでのリサイズ操作自体は
 * 今まで通りできるが、ファイルを閉じて再度開くと 1.00 にリセットされる）。
 */
export const imageBlockSchemaWithAlt = imageBlockSchema.extendSchema((prev) => {
  return (ctx) => {
    const baseSchema = prev(ctx);
    return {
      ...baseSchema,
      attrs: {
        ...baseSchema.attrs,
        alt: { default: "", validate: "string" },
      },
      parseDOM: [
        {
          tag: `img[data-type="${IMAGE_DATA_TYPE}"]`,
          getAttrs: (dom) => {
            if (!(dom instanceof HTMLElement)) {
              throw new Error(`Expected HTMLElement, got ${typeof dom}`);
            }
            return {
              src: dom.getAttribute("src") || "",
              caption: dom.getAttribute("caption") || "",
              alt: dom.getAttribute("alt") || "",
              ratio: Number(dom.getAttribute("ratio") ?? 1),
            };
          },
        },
      ],
      parseMarkdown: {
        match: baseSchema.parseMarkdown.match,
        runner: (state, node, type) => {
          state.addNode(type, {
            src: node.url,
            caption: node.title ?? "",
            alt: node.alt ?? "",
            ratio: 1,
          });
        },
      },
      toMarkdown: {
        match: baseSchema.toMarkdown.match,
        runner: (state, node) => {
          state.openNode("paragraph");
          state.addNode("image", undefined, undefined, {
            title: node.attrs.caption,
            url: node.attrs.src,
            alt: node.attrs.alt,
          });
          state.closeNode();
        },
      },
    };
  };
});
