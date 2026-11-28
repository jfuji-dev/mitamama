import type { Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode, NodeType } from "@milkdown/kit/prose/model";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import { clearTextInCurrentBlockCommand, paragraphSchema } from "@milkdown/kit/preset/commonmark";
import { footnoteDefinitionSchema, footnoteReferenceSchema } from "@milkdown/kit/preset/gfm";
import { TextSelection } from "@milkdown/kit/prose/state";

/** 脚注参照 `#fnref-<label>` と脚注本体 `#fn-<label>` を繋ぐアンカーID の接頭辞。 */
const REF_ID_PREFIX = "fnref-";
const DEF_ID_PREFIX = "fn-";

/**
 * 脚注参照（本文中の `[^1]`）を、対応する脚注本体へジャンプするリンクとして
 * レンダリングするための toDOM 上書き。
 *
 * 素の preset-gfm は `<sup data-label="1">1</sup>` を出すだけでリンクを
 * 持たない。ここでは中身を `<a href="#fn-1">` に差し替えるだけで、
 * parseDOM 側はラベルを `sup` 自身の `data-label` から読む実装のまま
 * なので変更不要（imageBlockSchemaWithAlt と同じ overwrite の要領）。
 * 実際のジャンプ動作は enableFootnoteNavigation() の click ハンドラで処理する
 * （contenteditable 内の <a> は素の遷移を起こしにくいため）。
 */
export const footnoteReferenceSchemaWithLink = footnoteReferenceSchema.extendSchema((prev) => {
  return (ctx) => {
    const baseSchema = prev(ctx);
    return {
      ...baseSchema,
      toDOM: (node) => {
        const label = node.attrs.label as string;
        return [
          "sup",
          { "data-label": label, "data-type": "footnote_reference" },
          [
            "a",
            {
              href: `#${DEF_ID_PREFIX}${label}`,
              id: `${REF_ID_PREFIX}${label}`,
              class: "footnote-ref",
              "data-footnote-ref": "",
            },
            label,
          ],
        ];
      },
    };
  };
});

/**
 * 脚注本体（`dl`）に、対応する脚注参照へ戻るリンクを持たせるための toDOM 上書き。
 *
 * `dt` のラベル部分（本文とは無関係な静的表示）だけを `<a href="#fnref-1">`
 * に差し替える。本文（`dd` 内の段落等）はコンテンツホール（`0`）のままで、
 * ProseMirror が管理する子ノードの描画には手を加えない。
 *
 * 本体そのものを文書の一番下に見せる処理は、ドキュメント構造
 * （＝Markdownへの保存位置）を変えたくないため CSS の flex order で行う
 * （styles/github.css の `dl[data-type="footnote_definition"]` 参照）。
 */
export const footnoteDefinitionSchemaWithLink = footnoteDefinitionSchema.extendSchema((prev) => {
  return (ctx) => {
    const baseSchema = prev(ctx);
    return {
      ...baseSchema,
      toDOM: (node) => {
        const label = node.attrs.label as string;
        return [
          "dl",
          {
            "data-label": label,
            "data-type": "footnote_definition",
            id: `${DEF_ID_PREFIX}${label}`,
          },
          [
            "dt",
            [
              "a",
              {
                href: `#${REF_ID_PREFIX}${label}`,
                class: "footnote-backref",
                "data-footnote-backref": "",
              },
              label,
            ],
          ],
          ["dd", 0],
        ];
      },
    };
  };
});

/**
 * スラッシュメニューから脚注を挿入する。
 *
 * 脚注には Milkdown 標準の挿入コマンドが存在しない（footnote_reference /
 * footnote_definition はパース・描画用のノード定義のみで、生成用の
 * Command も InputRule も preset-gfm に無い）ため、ここで自前で
 * トランザクションを組み立てる: カーソル位置に footnote_reference を
 * 差し込み、対応する footnote_definition を文末に追加してカーソルを
 * その本文欄へ移動する。
 */
export function insertFootnote(ctx: Ctx): void {
  ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);

  const view = ctx.get(editorViewCtx);
  const refType = footnoteReferenceSchema.type(ctx);
  const defType = footnoteDefinitionSchema.type(ctx);
  const paragraph = paragraphSchema.type(ctx);

  const label = nextUnusedLabel(view.state.doc, refType, defType);

  view.dispatch(view.state.tr.replaceSelectionWith(refType.create({ label }), false));

  const endPos = view.state.doc.content.size;
  const defNode = defType.create({ label }, paragraph.create());
  const tr = view.state.tr.insert(endPos, defNode);
  const cursorPos = Math.min(endPos + 2, tr.doc.content.size);
  view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos))).scrollIntoView());
}

/** 文書中でまだ使われていない最小の連番ラベルを返す。 */
function nextUnusedLabel(doc: ProseNode, ...labelledTypes: NodeType[]): string {
  const usedLabels = new Set<string>();
  doc.descendants((node) => {
    if (labelledTypes.includes(node.type)) {
      usedLabels.add(String(node.attrs.label));
    }
  });
  let n = 1;
  while (usedLabels.has(String(n))) {
    n += 1;
  }
  return String(n);
}

/**
 * 脚注のジャンプリンク（本文の参照 → 文末の脚注本体、およびその逆）を
 * クリックしたときに、実際にスクロールして移動させる。
 *
 * `<a href="#...">` を contenteditable 内に置いても、ブラウザの既定の
 * アンカー遷移はカーソル位置操作と競合して安定して起きない（起きても
 * 一瞬でジャンプ後の見た目が更新されない場合がある）ため、クリックを
 * 自前で処理して preventDefault の上で scrollIntoView する。イベントは
 * ルート要素に1つだけ委譲で仕込む（脚注参照/本体は編集で増減するため、
 * 個々のリンクへ都度バインドし直す必要がない）。
 */
export function enableFootnoteNavigation(root: HTMLElement): void {
  root.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const link = target.closest<HTMLAnchorElement>(
      "a[data-footnote-ref], a[data-footnote-backref]",
    );
    const href = link?.getAttribute("href");
    if (!href?.startsWith("#")) {
      return;
    }
    const destination = document.getElementById(href.slice(1));
    if (!destination) {
      return;
    }
    event.preventDefault();
    destination.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}
