import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import { headingSchema, wrapInHeadingCommand } from "@milkdown/kit/preset/commonmark";
import { textblockTypeInputRule } from "@milkdown/kit/prose/inputrules";
import { $inputRule } from "@milkdown/kit/utils";
import { headingIcon } from "../icons";
import { t } from "../l10n";

/**
 * 見出しのレベルを、思ったとおりに変えられるようにする（#27）。
 *
 *  - 行頭で `#` を打ったとき、打った数をそのままレベルにする。Milkdown 標準の入力ルールは
 *    すでに見出しの行では今のレベルに足すので、H2 の行頭で `# ` と打つと H3 になっていた
 *  - 選択ツールバーに H1〜H6 のボタンを足す。標準の見出しの項目はスラッシュメニューだけで、
 *    文字のある行では使えない（実行すると行の文字を消してから見出しにする）
 */

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

/** 標準の wrapInHeadingInputRule の代わり。打った `#` の数をそのままレベルにする。 */
export const headingLevelInputRule = $inputRule((ctx) =>
  textblockTypeInputRule(/^(#{1,6})\s$/, headingSchema.type(ctx), (match) => ({ level: match[1].length })),
);

/** 選択範囲の先頭の行の見出しレベル。見出しでなければ 0。 */
function currentLevel(ctx: Ctx): number {
  const { parent } = ctx.get(editorViewCtx).state.selection.$from;
  return parent.type === headingSchema.type(ctx) ? Number(parent.attrs.level) : 0;
}

/** 選択した行を見出し `level` にする。すでにそのレベルなら段落に戻す。 */
export function toggleHeading(ctx: Ctx, level: number): void {
  ctx.get(commandsCtx).call(wrapInHeadingCommand.key, currentLevel(ctx) === level ? 0 : level);
}

interface ToolbarItem {
  icon: string;
  label?: string;
  active: (ctx: Ctx) => boolean;
  onRun: (ctx: Ctx) => void;
}

interface ToolbarBuilder {
  addGroup: (key: string, label: string) => { addItem: (key: string, item: ToolbarItem) => unknown };
  build: () => unknown[];
}

/** Crepe の選択ツールバー（featureConfigs の buildToolbar）の先頭に、見出しのボタンを足す。 */
export function addHeadingToolbarItems(builder: ToolbarBuilder): void {
  const group = builder.addGroup("heading", "Heading");
  for (const level of HEADING_LEVELS) {
    group.addItem(`heading-${level}`, {
      icon: headingIcon(level),
      label: t("Heading {0}", level),
      active: (ctx) => currentLevel(ctx) === level,
      onRun: (ctx) => toggleHeading(ctx, level),
    });
  }
  // addGroup は末尾に足すので、先頭へ移す
  const groups = builder.build();
  groups.unshift(groups.pop());
}
