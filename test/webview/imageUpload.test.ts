// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FromWebviewOf } from "../../src/messages";
import {
  rejectImageUpload,
  resolveImageUpload,
  uploadImageFile,
} from "../../src/webview/features/imageUpload";
import { postToHost } from "../../src/webview/vscodeApi";

// 実物は acquireVsCodeApi() を呼ぶので、Webview の外では差し替える。
vi.mock("../../src/webview/vscodeApi", () => ({ postToHost: vi.fn() }));

const postToHostMock = vi.mocked(postToHost);

/** uploadImageFile を呼び、ホストへ送られた saveImage メッセージを待って返す。 */
async function startUpload(file: File) {
  const callsBefore = postToHostMock.mock.calls.length;
  const upload = uploadImageFile(file);
  await vi.waitFor(() => expect(postToHostMock).toHaveBeenCalledTimes(callsBefore + 1));
  const message = postToHostMock.mock.lastCall![0] as FromWebviewOf<"saveImage">;
  return { upload, message };
}

beforeEach(() => {
  postToHostMock.mockClear();
});

describe("uploadImageFile", () => {
  it("ファイルを data URL にしてホストへ saveImage を送る", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" });

    const { message } = await startUpload(file);

    expect(message).toMatchObject({ type: "saveImage", fileName: "photo.png" });
    expect(message.requestId).toEqual(expect.any(String));
    expect(message.dataUrl).toBe("data:image/png;base64,AQID");
  });

  it("imageSaved の応答で保存先パスに解決する", async () => {
    const { upload, message } = await startUpload(new File(["x"], "a.png", { type: "image/png" }));

    resolveImageUpload(message.requestId, "img/a.png");

    await expect(upload).resolves.toBe("img/a.png");
  });

  it("imageSaveError の応答で失敗する", async () => {
    const { upload, message } = await startUpload(new File(["x"], "a.png", { type: "image/png" }));

    rejectImageUpload(message.requestId, "disk full");

    await expect(upload).rejects.toThrow("disk full");
  });

  it("requestId ごとに対応する Promise だけを解決する", async () => {
    const first = await startUpload(new File(["1"], "1.png", { type: "image/png" }));
    const second = await startUpload(new File(["2"], "2.png", { type: "image/png" }));
    expect(first.message.requestId).not.toBe(second.message.requestId);

    resolveImageUpload(second.message.requestId, "img/2.png");
    resolveImageUpload(first.message.requestId, "img/1.png");

    await expect(first.upload).resolves.toBe("img/1.png");
    await expect(second.upload).resolves.toBe("img/2.png");
  });

  it("応答済みの requestId への二重応答は無視する", async () => {
    const { upload, message } = await startUpload(new File(["x"], "a.png", { type: "image/png" }));

    resolveImageUpload(message.requestId, "img/a.png");
    expect(() => rejectImageUpload(message.requestId, "late")).not.toThrow();

    await expect(upload).resolves.toBe("img/a.png");
  });

  it("未知の requestId への応答は無視する", () => {
    expect(() => resolveImageUpload("unknown", "img/x.png")).not.toThrow();
    expect(() => rejectImageUpload("unknown", "error")).not.toThrow();
  });
});
