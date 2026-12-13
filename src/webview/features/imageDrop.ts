import { dropIndicatorState } from "@milkdown/kit/plugin/cursor";
import type { Node } from "@milkdown/kit/prose/model";
import { Fragment, Slice } from "@milkdown/kit/prose/model";
import { NodeSelection, Plugin, PluginKey } from "@milkdown/kit/prose/state";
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
 * ドロップした位置から、画像を入れる場所を決める。どこに落としても必ずどこかに入れる。
 *
 * @param pos マウスの位置。
 * @param linePos ドラッグ中に挿入位置の線が出ていた位置。単独行の画像は線の所に入れる。
 */
function findImageTarget(doc: Node, pos: number, linePos: number): Target {
  const { nodes } = doc.type.schema;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    // 表のセルには単独行の画像を置けず、表の外に出てしまうので、文中の画像として入れる。
    // セルの中身は必ず段落 1 つ。余白に落としたとき（位置が段落の外）は、段落の端に寄せる。
    if (/^table_(cell|header)$/.test($pos.node(depth).type.name)) {
      const at = Math.min(Math.max(pos, $pos.start(depth) + 1), $pos.end(depth) - 1);
      return { from: at, to: at, nodeName: "image" };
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
  const $line = doc.resolve(linePos);
  // リストの項目の間の線では、リストの外に出さず、線の上の項目の中に入れる。
  const line = $line.nodeBefore?.type.name === "list_item" ? linePos - 1 : linePos;
  const point =
    dropPoint(doc, line, new Slice(Fragment.from(block.create()), 0, 0)) ??
    // フロントマターより前には何も置けないので、その直後に入れる。
    doc.firstChild?.nodeSize ??
    0;
  return { from: point, to: point, nodeName: "image-block" };
}

/** 文書の末尾。最後が空行なら、その行と置き換わるように行の中の位置を返す。 */
function endPosition(doc: Node): number {
  const last = doc.lastChild;
  return last?.type.name === "paragraph" && last.content.size === 0
    ? doc.content.size - 1
    : doc.content.size;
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
      view: (view) => {
        // ProseMirror の handleDrop や handleDOMEvents では受けない。表・コードブロック・
        // mermaid などのノードビューの上と、本文より下の余白では呼ばれないため。
        // キャプチャで先に受けて preventDefault すると、ProseMirror も CodeMirror も
        // 自分では処理しない（何もしないとパスの文字列が本文に入る）。
        const onDrop = (event: DragEvent) => {
          const uris = imageUris(event.dataTransfer?.getData(URI_LIST_TYPE) ?? "");
          if (!view.editable || uris.length === 0) {
            return;
          }
          event.preventDefault();
          const { doc } = view.state;
          const pos =
            view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? endPosition(doc);
          const linePos = ctx.get(dropIndicatorState.key)?.pos ?? pos;
          void insertImages(view, uris, findImageTarget(doc, pos, linePos));
        };
        document.addEventListener("drop", onDrop, true);
        return { destroy: () => document.removeEventListener("drop", onDrop, true) };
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
    tr.replaceWith(from, current.to, images);
    // 入れた画像（複数なら最後のもの）を選択する。カーソルが元の位置のままだと、
    // フォーカスや次の入力で画面がそこへ飛び、落とした画像が見えなくなる。
    const end = from + images.reduce((size, image) => size + image.nodeSize, 0);
    tr.setSelection(NodeSelection.create(tr.doc, end - images[images.length - 1].nodeSize));
  }
  view.dispatch(tr);
  view.focus();
  if (tr.selection instanceof NodeSelection && tr.docChanged) {
    revealImage(view.nodeDOM(tr.selection.from));
  }
}

/**
 * 入れた画像が画面の外なら、見える所までスクロールする。縦に長い画像や図に落とすと、
 * その前後（画面の外）に入り、入っていないように見えるため。
 */
function revealImage(dom: globalThis.Node | null): void {
  if (!(dom instanceof HTMLElement)) {
    return;
  }
  const reveal = () => dom.scrollIntoView({ block: "nearest" });
  reveal();
  // 読み込みが終わるまで高さが決まらない。
  dom.querySelector("img")?.addEventListener("load", reveal, { once: true });
}
