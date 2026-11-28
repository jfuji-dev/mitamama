import DOMPurify from "dompurify";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * プレビュー（mermaid の SVG・数式の HTML）をサニタイズする。
 *
 * Crepe（@milkdown/components の preview-panel）は組み込みの renderPreview
 * 経由で描画した内容を DOMPurify でサニタイズしてから innerHTML に入れている。
 * Crepe を経由せずにプレビューを DOM に入れる所（mermaid のスタイル切替時の
 * 描き直し、HTML 書き出し）では、ここで同じサニタイズを行う。
 * mermaid v11+ は flowchart のノードラベルに foreignObject を使うため
 * （CVE-2020-26870 対策として SVG コンテキスト外の foreignObject だけ除去する）、
 * Crepe 側の設定と同じルールを踏襲している。
 *
 * mermaid 本体を読み込まずに使えるよう、mermaidRenderer.ts から分けてある。
 */
let cachedSanitize: ((dirty: string) => string) | undefined;
export function sanitizeSvg(dirty: string): string {
  if (!cachedSanitize) {
    const purify = DOMPurify();
    const config = {
      ADD_TAGS: ["foreignObject"],
      ADD_ATTR: ["xmlns"],
      HTML_INTEGRATION_POINTS: { foreignobject: true },
    };
    purify.addHook("uponSanitizeElement", (node, data) => {
      if (data.tagName === "foreignobject") {
        const parent = (node as Element).parentElement;
        if (!parent || parent.namespaceURI !== SVG_NAMESPACE) {
          node.parentNode?.removeChild(node);
        }
      }
    });
    cachedSanitize = (d: string) => purify.sanitize(d, config);
  }
  return cachedSanitize(dirty);
}
