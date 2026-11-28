// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COPY_FEEDBACK_DURATION_MS,
  enableCodeCopyFeedback,
  showCodeCopied,
  showCopyFeedback,
} from "../../src/webview/features/copyFeedback";

let button: HTMLButtonElement;
const icon = () => button.querySelector(".milkdown-icon")!.innerHTML;
const messages = () => [...document.querySelectorAll(".copy-feedback")].map((el) => el.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `
    <div id="app"><div class="milkdown-code-block">
      <button class="copy-button"><span class="milkdown-icon"><i></i></span>Copy</button>
    </div></div>`;
  button = document.querySelector("button")!;
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

describe("showCopyFeedback", () => {
  it("チェックアイコンとメッセージを出し、時間が経つと元に戻す", () => {
    showCopyFeedback(button, "Image copied");

    expect(icon()).toContain("<svg");
    expect(messages()).toEqual(["Image copied"]);

    vi.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS);

    expect(icon()).toBe("<i></i>");
    expect(messages()).toEqual([]);
  });

  it("続けて呼んでもメッセージは 1 つで、元のアイコンに戻る", () => {
    showCopyFeedback(button, "Image copied");
    vi.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS - 1);
    showCopyFeedback(button, "Image copied");
    vi.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS - 1);

    expect(messages()).toEqual(["Image copied"]);

    vi.advanceTimersByTime(1);

    expect(icon()).toBe("<i></i>");
  });
});

describe("showCodeCopied", () => {
  it("直前にクリックされた Copy ボタンに表示する", () => {
    enableCodeCopyFeedback(document.getElementById("app")!);
    button.click();
    showCodeCopied();

    expect(icon()).toContain("<svg");
    expect(messages()).toEqual(["Code block copied"]);
  });
});
