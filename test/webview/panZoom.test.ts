// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_SCALE,
  PanZoom,
  ZOOM_STEP,
  type PanZoomState,
} from "../../src/webview/mermaidPreview/panZoom";

const CONTAINER = { width: 400, height: 300 };

function setup(options: { svg?: { width: number; height: number }; saved?: PanZoomState } = {}) {
  const container = document.createElement("div");
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: CONTAINER.width, height: CONTAINER.height }) as DOMRect;
  const content = document.createElement("div");
  const svgSize = options.svg ?? { width: 800, height: 600 };
  content.innerHTML = `<svg width="${svgSize.width}" height="${svgSize.height}"></svg>`;
  container.append(content);
  document.body.append(container);

  let saved: PanZoomState | undefined = options.saved;
  const panZoom = new PanZoom(container, content, {
    storage: {
      load: () => saved,
      save: (state) => {
        saved = state;
      },
    },
    // レイアウト待ちを同期実行にする。
    schedule: (callback) => callback(),
  });
  return { panZoom, container, content, saved: () => saved };
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("初期表示", () => {
  it("パネルより大きい図は、余白 16px を残して収まる倍率で中央に置く", () => {
    const { panZoom, content } = setup();

    panZoom.initialize();

    // min(1, (400-32)/800, (300-32)/600) = 0.44666...
    const scale = 268 / 600;
    const state = panZoom.getState();
    expect(state.scale).toBeCloseTo(scale);
    expect(state.translateX).toBeCloseTo((400 - 800 * scale) / 2);
    expect(state.translateY).toBeCloseTo((300 - 600 * scale) / 2);
    // style に書き戻した値は DOM 側で丸められることがある（jsdom 31 は 6 桁）ので数値で比べる。
    const appliedScale = Number(/scale\(([^)]+)\)/.exec(content.style.transform)?.[1]);
    expect(appliedScale).toBeCloseTo(state.scale, 5);
  });

  it("パネルより小さい図は拡大せず等倍で中央に置く", () => {
    const { panZoom } = setup({ svg: { width: 200, height: 100 } });

    panZoom.initialize();

    expect(panZoom.getState()).toEqual({ scale: 1, translateX: 100, translateY: 100 });
  });

  it("保存済みの状態があれば復元する", () => {
    const saved = { scale: 2, translateX: -50, translateY: 30 };
    const { panZoom } = setup({ saved });

    panZoom.initialize();

    expect(panZoom.getState()).toEqual(saved);
  });

  it("壊れた保存状態は無視してフィットする", () => {
    const { panZoom } = setup({
      svg: { width: 200, height: 100 },
      saved: { scale: Number.NaN, translateX: 0, translateY: 0 },
    });
    panZoom.initialize();
    expect(panZoom.getState().scale).toBe(1);
  });
});

describe("ズーム", () => {
  it("ボタンのズームはパネル中央を基準にし、状態を保存する", () => {
    const { panZoom, saved } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    panZoom.zoomIn();

    // 中央 (200,150) の下にある図上の点 (100,50) が動かない。
    const state = panZoom.getState();
    expect(state.scale).toBeCloseTo(ZOOM_STEP);
    expect(200 - state.translateX).toBeCloseTo(100 * ZOOM_STEP);
    expect(150 - state.translateY).toBeCloseTo(50 * ZOOM_STEP);
    expect(saved()).toEqual(state);
  });

  it("Alt+ホイールはマウス位置を基準にズームし、上限で止まる", () => {
    const { panZoom, container } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    for (let i = 0; i < 50; i++) {
      container.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, altKey: true, clientX: 150, clientY: 120 }));
    }

    expect(panZoom.getState().scale).toBe(MAX_SCALE);
  });

  it("Alt なしのホイールではズームしない", () => {
    const { panZoom, container } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    container.dispatchEvent(new WheelEvent("wheel", { deltaY: -200 }));

    expect(panZoom.getState().scale).toBe(1);
  });

  it("Alt+クリックで拡大、Alt+Shift+クリックで縮小する", () => {
    const { panZoom, container } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    container.dispatchEvent(new MouseEvent("click", { altKey: true, clientX: 10, clientY: 10 }));
    expect(panZoom.getState().scale).toBeCloseTo(ZOOM_STEP);

    container.dispatchEvent(new MouseEvent("click", { altKey: true, shiftKey: true, clientX: 10, clientY: 10 }));
    expect(panZoom.getState().scale).toBeCloseTo(1);
  });
});

describe("パン", () => {
  it("Alt+ドラッグで移動する", () => {
    const { panZoom, container } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    container.dispatchEvent(new MouseEvent("mousedown", { button: 0, altKey: true, clientX: 10, clientY: 10 }));
    document.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 40, clientY: 30 }));
    document.dispatchEvent(new MouseEvent("mouseup"));

    expect(panZoom.getState()).toEqual({ scale: 1, translateX: 130, translateY: 120 });
  });

  it("Alt なしのドラッグは、パンモードのときだけ移動する", () => {
    const { panZoom, container } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();
    const drag = () => {
      container.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 0, clientY: 0 }));
      document.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 20, clientY: 0 }));
      document.dispatchEvent(new MouseEvent("mouseup"));
    };

    drag();
    expect(panZoom.getState().translateX).toBe(100);

    expect(panZoom.togglePanMode()).toBe(true);
    drag();
    expect(panZoom.getState().translateX).toBe(120);
  });
});

describe("reset / contentChanged", () => {
  it("reset で初期表示に戻し、保存済みの状態を破棄する", () => {
    const { panZoom, saved } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();
    panZoom.zoomIn();

    panZoom.reset();

    expect(panZoom.getState()).toEqual({ scale: 1, translateX: 100, translateY: 100 });
    expect(saved()).toBeUndefined();
  });

  it("操作前に図の寸法が変わったらフィットし直すが、操作後は維持する", () => {
    const { panZoom, content } = setup({ svg: { width: 200, height: 100 } });
    panZoom.initialize();

    content.innerHTML = '<svg width="100" height="100"></svg>';
    panZoom.contentChanged();
    expect(panZoom.getState()).toEqual({ scale: 1, translateX: 150, translateY: 100 });

    panZoom.zoomIn();
    const zoomed = panZoom.getState();
    content.innerHTML = '<svg width="300" height="100"></svg>';
    panZoom.contentChanged();
    expect(panZoom.getState()).toEqual(zoomed);
  });
});
