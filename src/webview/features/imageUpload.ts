import { t } from "../l10n";
import { postToHost } from "../vscodeApi";

/**
 * 画像アップロードのリクエストIDから、拡張機能ホストの応答（imageSaved /
 * imageSaveError）を待っている Promise の resolve/reject を引けるようにする。
 * postMessage は一方向なので、この Map で擬似的な request/response を実現する。
 */
const pendingUploads = new Map<
  string,
  { resolve: (path: string) => void; reject: (error: Error) => void }
>();

/**
 * Crepe の画像アップロード UI（スラッシュメニューの Image、貼り付けボックスの
 * Upload）、およびエディタ本文へのクリップボード貼り付け・ファイルドラッグ＆
 * ドロップ（いずれも Crepe.Feature.ImageBlock を有効化すると内部で共通の
 * onUpload に集約される）から呼ばれる。既定の実装は URL.createObjectURL による
 * blob URL を返すが、blob URL は Webview のセッションに紐づく一時参照で
 * ファイルを閉じて開き直すと表示できなくなるため、代わりに拡張機能ホストへ
 * ファイル本体を渡して .md と同じディレクトリ配下（設定可能）に保存してもらい、
 * 返ってきた相対パスを src として使う。
 */
export function uploadImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const requestId = crypto.randomUUID();
      pendingUploads.set(requestId, { resolve, reject });
      postToHost({
        type: "saveImage",
        requestId,
        fileName: file.name,
        dataUrl: reader.result as string,
      });
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error(t("Failed to read the image.")));
    };
    reader.readAsDataURL(file);
  });
}

/**
 * すでにあるファイルの URI から、本文に書くパスを得る（features/imageDrop.ts）。
 * 応答は画像の保存と同じ imageSaved / imageSaveError で返る。
 */
export function linkImageFile(uri: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    pendingUploads.set(requestId, { resolve, reject });
    postToHost({ type: "linkImage", requestId, uri });
  });
}

/** ホストから保存完了（imageSaved）が返ってきたときに、待っている Promise を解決する。 */
export function resolveImageUpload(requestId: string, savedPath: string): void {
  takePending(requestId)?.resolve(savedPath);
}

/** ホストから保存失敗（imageSaveError）が返ってきたときに、待っている Promise を失敗させる。 */
export function rejectImageUpload(requestId: string, message: string): void {
  takePending(requestId)?.reject(new Error(message));
}

function takePending(requestId: string) {
  const pending = pendingUploads.get(requestId);
  pendingUploads.delete(requestId);
  return pending;
}
