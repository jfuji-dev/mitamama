import { t } from "./l10n";
import type { LanguageDescription } from "@codemirror/language";
import { Crepe } from "@milkdown/crepe";
import { editorViewCtx, parserCtx } from "@milkdown/kit/core";
import { Selection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { remarkPreserveEmptyLinePlugin, wrapInHeadingInputRule } from "@milkdown/kit/preset/commonmark";
import { replaceAll } from "@milkdown/kit/utils";
import { codeBlockConfig } from "@milkdown/kit/component/code-block";
import { keepFocusedSourceEditorOpen } from "./codeBlockDom";
import { showCodeCopied } from "./features/copyFeedback";
import {
  footnoteDefinitionSchemaWithLink,
  footnoteReferenceSchemaWithLink,
  insertFootnote,
} from "./features/footnote";
import { createDiffViewPlugin, setDiffBase } from "./features/diffView";
import {
  configureFrontmatterBlockFilter,
  docSchemaWithFrontmatter,
  frontmatterKeymap,
  frontmatterSchema,
  insertFrontmatter,
  remarkFrontmatterPlugin,
} from "./features/frontmatter";
import { addHeadingToolbarItems, headingLevelInputRule } from "./features/headingLevel";
import { imageBlockSchemaWithAlt } from "./features/imageBlock";
import { imageDropPlugin } from "./features/imageDrop";
import { uploadImageFile } from "./features/imageUpload";
import { configureLinkRemoval, emptyLinkRemovalPlugin, stableLinkTooltipPlugin } from "./features/linkRemoval";
import { htmlBreakSchema, lineBreakKeymap, remarkHtmlBreakPlugin } from "./features/lineBreak";
import { mathRemovalPlugin } from "./features/mathRemoval";
import { insertMermaidBlock, renderMermaidPreview } from "./features/mermaid";
import { insertPageBreak, pageBreakSchema, remarkPageBreakPlugin } from "./features/pageBreak";
import { footnoteMenuIcon, frontmatterMenuIcon, mermaidMenuIcon, pageBreakMenuIcon } from "./icons";

/** Crepe インスタンスを包んで、Webview の他の部分が必要とする操作だけを見せる。 */
export interface MarkdownEditor {
  /** 拡張機能ホストから届いた本文を流し込む（これ自身は編集として扱わない）。 */
  setMarkdown(text: string): void;
  /**
   * ProseMirror の EditorView を借りる。エディタがまだ準備できていない等の
   * 稀な状態では何もせず undefined を返す。
   */
  withView<T>(fn: (view: EditorView) => T): T | undefined;
  /**
   * 差分表示の元の版を設定する。現在の本文との差分がハイライトされ、以後の編集にも追従する。
   * null で差分表示を解除する。
   */
  setDiffBase(text: string | null): void;
  /** 読み取り専用にする（ステージ済みの変更の差分など、書き込めない版を表示するとき）。 */
  setReadonly(readonly: boolean): void;
  /**
   * コードブロックのプレビュー（mermaid の図・数式）を描く関数。Crepe が画面のプレビューに
   * 使っているものそのもの。Crepe は画面外のコードブロックを描画しないので、
   * HTML 書き出しではこれで描き直す（features/exportSnapshot.ts）。
   */
  getCodePreviewRenderer(): CodePreviewRenderer | undefined;
  /**
   * コードブロックの言語一覧（Crepe が CodeMirror に渡しているもの）。HTML 書き出しで
   * 画面と同じ言語定義を使って色分けするため（features/exportCodeBlock.ts）。
   */
  getCodeLanguages(): readonly LanguageDescription[];
}

/** Crepe の codeBlockConfig.renderPreview の型。 */
export type CodePreviewRenderer = (
  language: string,
  content: string,
  applyPreview: (value: null | string | HTMLElement) => void,
) => void | null | string | HTMLElement;

/**
 * WYSIWYG エディタ本体（Milkdown Crepe）を組み立てて起動する。
 *
 * @param onMarkdownChange ユーザーの編集で本文が変わったときに呼ばれる。
 *   setMarkdown() で流し込んだ内容が返ってきただけのときは呼ばれない。
 */
export async function createMarkdownEditor(options: {
  root: HTMLElement;
  onMarkdownChange: (markdown: string) => void;
  /** 差分のハイライトを描き直したときに呼ばれる。 */
  onDiffDecorationsChange?: () => void;
}): Promise<MarkdownEditor> {
  const crepe = new Crepe({
    root: options.root,
    defaultValue: "",
    features: {
      // 数式（インライン $...$ / ブロック $$...$$）。KaTeX で描画する。
      // "$100 と $200" のような文章中の $ 記号も数式として解釈され得るが、
      // 元のテキストとして往復はする（見た目が一時的に崩れるだけ）ので許容する。
      [Crepe.Feature.Latex]: true,

      // 画像の挿入 UI（スラッシュメニューの Image、アップロード/リンク貼り付け、
      // リサイズ・キャプション）を有効化。素の image-block ノードは alt を
      // リサイズ比率の保存場所として使ってしまうため、下の
      // imageBlockSchemaWithAlt で上書きしている。
      [Crepe.Feature.ImageBlock]: true,
    },
    featureConfigs: {
      [Crepe.Feature.ImageBlock]: {
        // block/inline どちらのアップロードにも使われる単一の onUpload。Crepe は
        // クリップボード貼り付け・ドラッグ＆ドロップもこの onUpload に委譲する
        // （@milkdown/crepe/src/core/builder.ts の uploadConfig.uploader 実装）ため、
        // ここを差し替えるだけで画像挿入の全経路がファイル保存方式になる。
        onUpload: uploadImageFile,
      },
      [Crepe.Feature.BlockEdit]: {
        // Advanced グループに mermaid・脚注・改ページなどを追加する。いずれも Crepe 標準の
        // Advanced 項目（Image/Code/Table/Math）だけでは記法を知らないと
        // 作れないための追加。
        buildMenu: (builder) => {
          const advanced = builder.getGroup("advanced");
          advanced.addItem("mermaid", {
            label: "Mermaid",
            icon: mermaidMenuIcon,
            onRun: insertMermaidBlock,
          });
          advanced.addItem("footnote", {
            label: "Footnote",
            icon: footnoteMenuIcon,
            onRun: insertFootnote,
          });
          advanced.addItem("frontmatter", {
            label: "Front Matter",
            icon: frontmatterMenuIcon,
            onRun: insertFrontmatter,
          });
          advanced.addItem("pageBreak", {
            label: t("Page break"),
            icon: pageBreakMenuIcon,
            onRun: insertPageBreak,
          });
        },
      },
      [Crepe.Feature.Toolbar]: {
        buildToolbar: addHeadingToolbarItems,
      },
      [Crepe.Feature.CodeMirror]: {
        renderPreview: renderMermaidPreview,
        // 既定はコード編集後に見るものが多い ("読み取り専用のときだけプレビュー")
        // だが、この拡張は WYSIWYG なので mermaid ブロックは開いた時点で図として見せる。
        previewOnlyByDefault: true,
        previewLabel: t("Preview"),
        onCopy: showCodeCopied,
      },
    },
  });

  // Crepe の各機能が内部で登録した素のノード定義を、上書き版に差し替える。
  // Crepe のコンストラクタは同期的に全機能を登録し終えてから戻るので、ここで
  // 追加する .use() は必ずそれより後にキューされ、同じノード名に対する定義として
  // 上書きになる（preset-commonmark の codeBlockSchema を feature/latex/index.js の
  // blockLatexSchema が上書きしているのと同じ仕組み）。
  crepe.editor.use(imageBlockSchemaWithAlt);
  // VSCode のエクスプローラーからの画像のドロップ（features/imageDrop.ts）。
  crepe.editor.use(imageDropPlugin);
  // フロントマター（`---` / `+++` で囲まれた文書先頭のメタデータ）。remark 側の
  // 拡張とノード定義、そして doc の内容式の絞り込みをまとめて入れる。
  crepe.editor.use(remarkFrontmatterPlugin);
  crepe.editor.use(frontmatterSchema);
  crepe.editor.use(docSchemaWithFrontmatter);
  crepe.editor.use(frontmatterKeymap);
  crepe.editor.config(configureFrontmatterBlockFilter);
  // 本文中や表のセル内の `<br>` を残す。空行用の `<br />` を取り除く標準の remark
  // プラグインより先に走らせる必要があるので、いったん外して後ろに登録し直す。
  void crepe.editor.remove(remarkPreserveEmptyLinePlugin.plugin);
  crepe.editor.use(remarkHtmlBreakPlugin);
  crepe.editor.use(remarkPreserveEmptyLinePlugin.plugin);
  crepe.editor.use(htmlBreakSchema);
  crepe.editor.use(lineBreakKeymap);
  // 改ページの HTML（`<div style="break-before: page;"></div>`）。
  crepe.editor.use(remarkPageBreakPlugin);
  crepe.editor.use(pageBreakSchema);
  // 行頭の `#` を、打った数のままのレベルにする（features/headingLevel.ts）。
  void crepe.editor.remove(wrapInHeadingInputRule);
  crepe.editor.use(headingLevelInputRule);
  // リンクの解除・編集をリンク全体に効かせる（features/linkRemoval.ts）。
  crepe.editor.config(configureLinkRemoval);
  crepe.editor.use(emptyLinkRemovalPlugin);
  crepe.editor.use(stableLinkTooltipPlugin);
  // 文中の数式を編集欄から解除できるようにする（features/mathRemoval.ts）。
  crepe.editor.use(mathRemovalPlugin);
  crepe.editor.use(footnoteReferenceSchemaWithLink);
  crepe.editor.use(footnoteDefinitionSchemaWithLink);
  crepe.editor.use(createDiffViewPlugin(() => options.onDiffDecorationsChange?.()));
  // 常時プレビュー表示のブロック（mermaid の図・数式）で、入力中にソース編集面が
  // 隠れて書けなくなるのを防ぐ（keepFocusedSourceEditorOpen 参照）。Crepe の
  // LaTeX 機能は renderPreview を自前の関数で包み直し、latex のときは内側
  // （上で渡した renderMermaidPreview）を呼ばない。そのため mermaid 用の関数の中では
  // なく、Crepe の全機能が設定を終えた後にここで一番外側から包む。
  crepe.editor.config((ctx) => {
    ctx.update(codeBlockConfig.key, (prev) => ({
      ...prev,
      renderPreview: (language, content, applyPreview) => {
        keepFocusedSourceEditorOpen();
        return prev.renderPreview(language, content, applyPreview);
      },
    }));
  });

  /**
   * 直前に自分が Webview へ流し込んだ内容を serializer にかけた文字列。
   *
   * Milkdown の markdownUpdated は内部で 200ms デバウンスされるため、
   * 同期的なフラグでは「遠隔反映による発火」を判別できない。
   * 代わりに内容そのものを突き合わせる。
   *
   * これは記法の正規化にも効く: 元ファイルが "- item" なら baseline も
   * serializer が出す "* item" になり、開いただけでは編集扱いにならない
   * （= ファイルが dirty にならない）。
   */
  let baseline: string | undefined;

  crepe.on((listener) => {
    listener.markdownUpdated((_ctx, markdown) => {
      if (markdown === baseline) {
        return;
      }
      baseline = markdown;
      options.onMarkdownChange(markdown);
    });
  });

  await crepe.create();

  const withView = <T>(fn: (view: EditorView) => T): T | undefined => {
    try {
      return crepe.editor.action((ctx) => fn(ctx.get(editorViewCtx)));
    } catch {
      // エディタがまだ準備できていない等、稀な状態では諦める。
      return undefined;
    }
  };

  return {
    setMarkdown: (text) => {
      // すでに同じ内容なら入れ直さない。replaceAll は本文を丸ごと置き換えるので
      // カーソルが文書の端へ飛んでしまう（自分が送った編集がそのまま返ってきた、
      // 保存時の整形で往復した、といった場合はここで止まる）。
      if (text === baseline) {
        return;
      }
      // 本当に外から変わった場合は、カーソルの位置をできるだけ元に戻す。
      const cursor = withView((view) => view.state.selection.from);
      crepe.editor.action(replaceAll(text));
      // replaceAll 後の doc を serializer にかけたもの。
      // このあと届く markdownUpdated はこれと一致するので送り返されない。
      baseline = crepe.getMarkdown();
      if (cursor !== undefined) {
        withView((view) => {
          const pos = Math.min(cursor, view.state.doc.content.size);
          view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos))));
        });
      }
    },
    withView,
    setDiffBase: (text) => {
      // 元の版も現在の版と同じパーサに通すことで、記法の揺れ（`-` と `*` など）は差分にならない。
      const base = text === null ? null : crepe.editor.action((ctx) => ctx.get(parserCtx)(text));
      withView((view) => setDiffBase(view, base));
    },
    setReadonly: (readonly) => {
      crepe.setReadonly(readonly);
    },
    getCodeLanguages: () => {
      try {
        return crepe.editor.action((ctx) => ctx.get(codeBlockConfig.key).languages);
      } catch {
        return [];
      }
    },
    getCodePreviewRenderer: () => {
      try {
        return crepe.editor.action((ctx) => ctx.get(codeBlockConfig.key).renderPreview);
      } catch {
        return undefined;
      }
    },
  };
}
