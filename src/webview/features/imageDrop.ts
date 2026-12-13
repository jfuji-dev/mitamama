import { dropIndicatorState } from "@milkdown/kit/plugin/cursor";
import type { Node } from "@milkdown/kit/prose/model";
import { Fragment, Slice } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { dropPoint } from "@milkdown/kit/prose/transform";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { linkImageFile } from "./imageUpload";

/**
 * VSCode のエクスプローラー（や編集中のタブ）から画像をドロップして挿入する（#36）。
 *
 * Finder などからのドロップはファイル本体が渡るので Crepe がそのまま扱えるが、
 * VSCode の中からのドロップで渡るのは URI の一覧だけで、何もしないと絶対パスの
 * 文字列が本文に入る。URI を拡張機能ホストに渡し、.md からの相対パスにしてもらう。
 *
 * VSCode は Shift を押している間だけドロップを Webview に渡す。拡張機能からは変えられない。
 */

/** VSCode がドラッグに載せる、URI の一覧（1 行に 1 つ）。 */
const URI_LIST_TYPE = "application/vnd.code.uri-list";

const IMAGE_PATH = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

/** VSCode の URI 一覧から、画像のものだけを取り出す。 */
export function imageUris(uriList: string): string[] {
  return uriList
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#") && IMAGE_PATH.test(line.replace(/[?#].*$/, "")));
}

/** 画像を入れる範囲と、単独行（image-block）・文中（image）のどちらで入れるか。 */
interface Target {
  from: number;
  to: number;
  nodeName: "image-block" | "image";
}

/**
 * ドロップした位置から、画像を入れる場所を決める。入れられなければ undefined。
 *
 * @param pos マウスの位置。
 * @param linePos ドラッグ中に挿入位置の線が出ていた位置。単独行の画像は線の所に入れる。
 */
function findImageTarget(doc: Node, pos: number, linePos: number): Target | undefined {
  const { nodes } = doc.type.schema;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    // 表のセルには単独行の画像を置けず、表の外に出てしまうので、文中の画像として入れる。
    if (/^table_(cell|header)$/.test($pos.node(depth).type.name)) {
      return $pos.parent.inlineContent ? { from: pos, to: pos, nodeName: "image" } : undefined;
    }
  }
  const block = nodes["image-block"];
  // 空行に落としたら、その行と置き換える（空の段落を残すと `<br />` として保存される）。
  if ($pos.depth > 0 && $pos.parent.type.name === "paragraph" && $pos.parent.content.size === 0) {
    const index = $pos.index(-1);
    if ($pos.node(-1).canReplaceWith(index, index + 1, block)) {
      return { from: $pos.before(), to: $pos.after(), nodeName: "image-block" };
    }
  }
  const point = dropPoint(doc, linePos, new Slice(Fragment.from(block.create()), 0, 0));
  return point === null ? undefined : { from: point, to: point, nodeName: "image-block" };
}

/**
 * ホストの応答を待っている挿入先。待つ間に本文が編集されたら位置をずらす。
 * キーはドロップごとに作る目印。
 */
type Pending = ReadonlyMap<symbol, Target>;
type PendingChange = { id: symbol; target?: Target };

const pendingKey = new PluginKey<Pending>("mitamama-image-drop");

/** エクスプローラーからの画像のドロップを受け取る ProseMirror プラグイン。 */
export const imageDropPlugin = $prose(
  (ctx) =>
    new Plugin<Pending>({
      key: pendingKey,
      state: {
        init: () => new Map(),
        apply: (tr, pending) => {
          const change = tr.getMeta(pendingKey) as PendingChange | undefined;
          if (!change && (pending.size === 0 || !tr.docChanged)) {
            return pending;
          }
          const next = new Map<symbol, Target>();
          for (const [id, target] of pending) {
            const from = tr.mapping.map(target.from, -1);
            next.set(id, { ...target, from, to: Math.max(from, tr.mapping.map(target.to, -1)) });
          }
          if (change?.target) {
            next.set(change.id, change.target);
          } else if (change) {
            next.delete(change.id);
          }
          return next;
        },
      },
      props: {
        // handleDrop で受けると、Crepe の挿入位置の線のプラグインが先に処理し、
        // パスの文字列を本文に入れてしまう。handleDOMEvents は必ずそれより先に呼ばれる。
        handleDOMEvents: {
          drop: (view, event) => {
            const uris = imageUris(event.dataTransfer?.getData(URI_LIST_TYPE) ?? "");
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            if (!view.editable || uris.length === 0 || pos === undefined) {
              return false;
            }
            event.preventDefault();
            const linePos = ctx.get(dropIndicatorState.key)?.pos ?? pos;
            const target = findImageTarget(view.state.doc, pos, linePos);
            if (target) {
              void insertImages(view, uris, target);
            }
            return true;
          },
        },
      },
    }),
);

async function insertImages(view: EditorView, uris: string[], target: Target): Promise<void> {
  const id = Symbol("image drop");
  view.dispatch(view.state.tr.setMeta(pendingKey, { id, target } satisfies PendingChange));

  // 失敗した画像はホスト側が通知を出すので、残りだけを入れる。
  const results = await Promise.allSettled(uris.map(linkImageFile));
  if (view.isDestroyed) {
    return;
  }
  const { state } = view;
  const tr = state.tr.setMeta(pendingKey, { id } satisfies PendingChange);
  const current = pendingKey.getState(state)?.get(id);
  const type = state.schema.nodes[target.nodeName];
  const images = results.flatMap((result) =>
    result.status === "fulfilled" ? [type.create({ src: result.value })] : [],
  );
  if (current && images.length > 0) {
    // 置き換えるはずの空行に、待つ間に文字が入っていたら消さずに後ろへ入れる。
    const from = state.doc.textBetween(current.from, current.to) === "" ? current.from : current.to;
    tr.replaceWith(from, current.to, images).scrollIntoView();
  }
  view.dispatch(tr);
  view.focus();
}
