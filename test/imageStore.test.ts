import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkExistingImage, saveUploadedImage } from "../src/imageStore";
import { __fileUri, __reset, __setConfig } from "./mocks/vscode";

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString("base64")}`;

let tmpDir: string;
let docDir: ReturnType<typeof __fileUri>;

beforeEach(async () => {
  __reset();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mitamama-test-"));
  docDir = __fileUri(tmpDir);
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("saveUploadedImage", () => {
  it("既定の img フォルダに保存し、docDir からの相対パスを返す", async () => {
    const saved = await saveUploadedImage(docDir, "photo.png", PNG_DATA_URL);

    expect(saved).toBe("img/photo.png");
    const written = await fs.readFile(path.join(tmpDir, "img", "photo.png"));
    expect(Buffer.compare(written, PNG_BYTES)).toBe(0);
  });

  it("設定されたネストしたフォルダに保存し、区切りは / で返す", async () => {
    __setConfig("mitamama.imageFolder", "assets/images");

    const saved = await saveUploadedImage(docDir, "photo.png", PNG_DATA_URL);

    expect(saved).toBe("assets/images/photo.png");
    await expect(fs.stat(path.join(tmpDir, "assets", "images", "photo.png"))).resolves.toBeTruthy();
  });

  it("同名ファイルがあれば -1, -2 を付けて衝突を避ける", async () => {
    expect(await saveUploadedImage(docDir, "photo.png", PNG_DATA_URL)).toBe("img/photo.png");
    expect(await saveUploadedImage(docDir, "photo.png", PNG_DATA_URL)).toBe("img/photo-1.png");
    expect(await saveUploadedImage(docDir, "photo.png", PNG_DATA_URL)).toBe("img/photo-2.png");
  });

  it.each([
    "data:image/png,notbase64",
    "image/png;base64,AAAA",
    "data:image/png;base64,",
    "",
  ])("不正なデータ URL %j は例外", async (dataUrl) => {
    await expect(saveUploadedImage(docDir, "photo.png", dataUrl)).rejects.toThrow(
      "The image data is not in a valid format.",
    );
  });

  describe("ファイル名のサニタイズ", () => {
    it.each([
      ["禁止記号を取り除く", 'a<b>c:d"e|f?g*h.png', "abcdefgh.png"],
      ["空白をハイフンにする", "my  screen shot.png", "my-screen-shot.png"],
      ["日本語はそのまま残す", "スクリーンショット.png", "スクリーンショット.png"],
      ["パス部分は捨ててベース名だけ使う", "../../etc/evil.png", "evil.png"],
      ["前後のドットやハイフンを落とす", "..-hidden-.png", "hidden.png"],
      ["拡張子は小文字にする", "PHOTO.PNG", "PHOTO.png"],
    ])("%s", async (_label, fileName, expected) => {
      expect(await saveUploadedImage(docDir, fileName, PNG_DATA_URL)).toBe(`img/${expected}`);
    });

    it.each([
      ["image/jpeg", "jpg"],
      ["image/svg+xml", "svg"],
      ["image/webp", "webp"],
      ["application/octet-stream", "png"],
    ])("拡張子が無いときは MIME タイプ %s から %s を補う", async (mimeType, ext) => {
      const dataUrl = `data:${mimeType};base64,${PNG_BYTES.toString("base64")}`;
      expect(await saveUploadedImage(docDir, "pasted", dataUrl)).toBe(`img/pasted.${ext}`);
    });

    it("名前が空になる場合はタイムスタンプで代替する", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(1_700_000_000_000);

      expect(await saveUploadedImage(docDir, "", PNG_DATA_URL)).toBe("img/image-1700000000000.png");
      expect(await saveUploadedImage(docDir, "???.png", PNG_DATA_URL)).toBe(
        "img/image-1700000000000-1.png",
      );
    });
  });
});

describe("linkExistingImage", () => {
  /** tmpDir をワークスペースとし、docs/ に .md がある想定。 */
  const link = async (...segments: string[]) => {
    const file = path.join(tmpDir, ...segments);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, PNG_BYTES);
    return linkExistingImage(__fileUri(path.join(tmpDir, "docs")), docDir, __fileUri(file));
  };

  it.each([
    ["同じフォルダ", ["docs", "a.png"], "a.png"],
    ["下のフォルダ", ["docs", "img", "a.png"], "img/a.png"],
    ["別のフォルダ", ["assets", "a.png"], "../assets/a.png"],
    ["URL で意味を持つ文字と空白", ["docs", "a b#1%.png"], "a%20b%231%25.png"],
    ["日本語", ["docs", "写真.png"], "写真.png"],
  ])("ワークスペース内の画像はコピーせず相対パスを返す（%s）", async (_label, segments, expected) => {
    expect(await link(...segments)).toBe(expected);
    if (segments[1] !== "img") {
      await expect(fs.stat(path.join(tmpDir, "docs", "img"))).rejects.toThrow();
    }
  });

  it("ワークスペースの外の画像は保存先フォルダにコピーする", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "mitamama-outside-"));
    try {
      const file = path.join(outside, "my photo.png");
      await fs.writeFile(file, PNG_BYTES);

      expect(await linkExistingImage(docDir, docDir, __fileUri(file))).toBe("img/my-photo.png");
      expect(await fs.readFile(path.join(tmpDir, "img", "my-photo.png"))).toEqual(PNG_BYTES);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
