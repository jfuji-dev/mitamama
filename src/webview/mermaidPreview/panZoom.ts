/**
 * mermaid プレビューパネルのパン・ズーム。
 *
 * VSCode 本体の mermaid-markdown-features 拡張（preview-src/chat/mermaidWebview.ts の
 * PanZoomHandler、「Open Diagram in Editor」で開いたタブ用の defaultView: 'fit'）と
 * 同じ操作体系にしてある:
 *  - 初期表示は図全体がパネルに収まる倍率（最大 1 倍）で中央に置く
 *  - Alt（Option）+ ドラッグ、またはパンモード中のドラッグでパン
 *  - トラックパッドのピンチ、Alt + ホイールでマウス位置を基準にズーム
 *  - Alt + クリックで拡大、Alt + Shift + クリックで縮小
 *  - ユーザーが操作するまではパネルのリサイズに合わせて再フィットする
 *  - パン・ズーム状態は storage に保存し、Webview の再生成時に復元する
 *
 * content には transform（translate + scale、原点は左上）を掛ける。
 * 基準寸法は content 内の <svg> の width/height 属性（mermaidPreview/main.ts が
 * viewBox の実寸を px で明示する）から読む。
 */

export interface PanZoomState {
  scale: number;
  translateX: number;
  translateY: number;
}

export interface PanZoomStorage {
  load(): PanZoomState | undefined;
  /** undefined はリセット（保存済み状態の破棄）。 */
  save(state: PanZoomState | undefined): void;
}

export interface PanZoomOptions {
  storage: PanZoomStorage;
  /** レイアウト確定を待つためのスケジューラ。既定は requestAnimationFrame（テストで差し替える）。 */
  schedule?: (callback: () => void) => void;
}

interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 5;
/** ボタン・Alt+クリックでの1段階あたりの拡大率。 */
export const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_FACTOR = 0.002;
/** ピンチ操作は deltaY が小さいので、ホイールより感度を上げる。 */
const PINCH_ZOOM_MULTIPLIER = 5;
const FIT_PADDING = 16;
/** これ以上動いたらクリックではなくドラッグとみなす（Alt+クリックのズームを抑止する）。 */
const DRAG_THRESHOLD = 3;

export class PanZoom {
  private scale = 1;
  private fitScale = 1;
  private translateX = 0;
  private translateY = 0;

  private isPanning = false;
  private hasDragged = false;
  private hasInteracted = false;
  private panModeEnabled = false;
  private startX = 0;
  private startY = 0;

  private readonly storage: PanZoomStorage;
  private readonly schedule: (callback: () => void) => void;

  constructor(
    private readonly container: HTMLElement,
    private readonly content: HTMLElement,
    options: PanZoomOptions,
  ) {
    this.storage = options.storage;
    this.schedule = options.schedule ?? ((callback) => requestAnimationFrame(callback));
    this.content.style.transformOrigin = "0 0";
    this.setupEventListeners();

    // パネルのリサイズ（エディタグループの分割など）は window の resize だけでは拾えないことがある。
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => this.handleResize());
      observer.observe(this.container);
      window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
    }
  }

  /** 保存済みの状態があれば復元し、無ければ図をフィットさせる。 */
  initialize(): void {
    const saved = this.storage.load();
    if (saved && isValidState(saved)) {
      this.updateFitScale();
      this.scale = saved.scale;
      this.translateX = saved.translateX;
      this.translateY = saved.translateY;
      this.hasInteracted = true;
      this.applyTransform();
      return;
    }
    this.schedule(() => this.fitContent());
  }

  /** 図を再描画して寸法が変わりうるとき（look/layout の変更）に呼ぶ。操作前ならフィットし直す。 */
  contentChanged(): void {
    this.updateFitScale();
    if (!this.hasInteracted) {
      this.schedule(() => this.fitContent());
    }
  }

  /** 初期表示（フィット + 中央寄せ）に戻し、保存済みの状態を破棄する。 */
  reset(): void {
    this.hasInteracted = false;
    this.storage.save(undefined);
    this.schedule(() => this.fitContent());
  }

  zoomIn(): void {
    const rect = this.container.getBoundingClientRect();
    this.zoomAtPoint(ZOOM_STEP, rect.width / 2, rect.height / 2);
  }

  zoomOut(): void {
    const rect = this.container.getBoundingClientRect();
    this.zoomAtPoint(1 / ZOOM_STEP, rect.width / 2, rect.height / 2);
  }

  /** パンモード（Alt なしのドラッグでパン）を切り替え、切り替え後の状態を返す。 */
  togglePanMode(): boolean {
    this.panModeEnabled = !this.panModeEnabled;
    this.setCursor(false, false);
    return this.panModeEnabled;
  }

  /** テスト・デバッグ用に現在の状態を返す。 */
  getState(): PanZoomState {
    return { scale: this.scale, translateX: this.translateX, translateY: this.translateY };
  }

  private setupEventListeners(): void {
    this.container.addEventListener("mousedown", (e) => this.handleMouseDown(e));
    document.addEventListener("mousemove", (e) => this.handleMouseMove(e));
    document.addEventListener("mouseup", () => this.handleMouseUp());
    this.container.addEventListener("click", (e) => this.handleClick(e));
    this.container.addEventListener("wheel", (e) => this.handleWheel(e), { passive: false });

    // Alt / Shift の押下状態に合わせてカーソルを変え、操作できることを示す。
    this.container.addEventListener("mousemove", (e) => this.updateCursorFromModifier(e));
    this.container.addEventListener("mouseenter", (e) => this.updateCursorFromModifier(e));
    window.addEventListener("keydown", (e) => this.handleKeyChange(e));
    window.addEventListener("keyup", (e) => this.handleKeyChange(e));
  }

  private handleKeyChange(e: KeyboardEvent): void {
    if ((e.key === "Alt" || e.key === "Shift") && !this.isPanning) {
      e.preventDefault();
      this.setCursor(e.altKey, e.shiftKey);
    }
  }

  private updateCursorFromModifier(e: MouseEvent): void {
    if (!this.isPanning) {
      this.setCursor(e.altKey, e.shiftKey);
    }
  }

  private setCursor(altKey: boolean, shiftKey: boolean): void {
    if (this.panModeEnabled || (altKey && !shiftKey)) {
      this.container.style.cursor = "grab";
    } else if (altKey && shiftKey) {
      this.container.style.cursor = "zoom-out";
    } else {
      this.container.style.cursor = "default";
    }
  }

  private handleClick(e: MouseEvent): void {
    if (!e.altKey || this.hasDragged) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = this.pointInContainer(e);
    this.zoomAtPoint(e.shiftKey ? 1 / ZOOM_STEP : ZOOM_STEP, x, y);
  }

  private handleWheel(e: WheelEvent): void {
    // ブラウザはピンチ操作を ctrlKey 付きの wheel イベントとして送ってくる。
    const isPinchZoom = e.ctrlKey;
    if (!e.altKey && !isPinchZoom) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const { x, y } = this.pointInContainer(e);
    const factor = isPinchZoom ? WHEEL_ZOOM_FACTOR * PINCH_ZOOM_MULTIPLIER : WHEEL_ZOOM_FACTOR;
    const newScale = clamp(this.scale * (1 - e.deltaY * factor), MIN_SCALE, MAX_SCALE);
    this.zoomTo(newScale, x, y);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (e.button !== 0 || (!this.panModeEnabled && !e.altKey)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.isPanning = true;
    this.hasDragged = false;
    this.startX = e.clientX - this.translateX;
    this.startY = e.clientY - this.translateY;
    this.container.style.cursor = "grabbing";
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.isPanning) {
      return;
    }
    // Webview の外でボタンを離した場合は mouseup が届かない。
    if (e.buttons === 0) {
      this.handleMouseUp();
      return;
    }
    const nextX = e.clientX - this.startX;
    const nextY = e.clientY - this.startY;
    if (Math.abs(nextX - this.translateX) > DRAG_THRESHOLD || Math.abs(nextY - this.translateY) > DRAG_THRESHOLD) {
      this.hasDragged = true;
    }
    this.translateX = nextX;
    this.translateY = nextY;
    this.applyTransform();
  }

  private handleMouseUp(): void {
    if (this.isPanning) {
      this.isPanning = false;
      this.setCursor(false, false);
      this.saveState();
    }
  }

  private handleResize(): void {
    this.updateFitScale();
    if (!this.hasInteracted) {
      this.fitContent();
    }
  }

  /**
   * factor 倍にズームする。ボタン・クリック操作では、図がフィット倍率より小さく
   * 見えている状態からでも MIN_SCALE を理由に拡大されてしまわないよう、下限を緩める。
   */
  private zoomAtPoint(factor: number, x: number, y: number): void {
    const minAllowed = Math.min(MIN_SCALE, this.fitScale, this.scale);
    this.zoomTo(clamp(this.scale * factor, minAllowed, MAX_SCALE), x, y);
  }

  /** (x, y)（コンテナ座標）の下にある図上の点を動かさずに、倍率を newScale にする。 */
  private zoomTo(newScale: number, x: number, y: number): void {
    const ratio = newScale / this.scale;
    this.translateX = x - (x - this.translateX) * ratio;
    this.translateY = y - (y - this.translateY) * ratio;
    this.scale = newScale;
    this.applyTransform();
    this.saveState();
  }

  private fitContent(): void {
    const size = this.contentSize();
    if (!size) {
      return;
    }
    const rect = this.container.getBoundingClientRect();
    this.scale = this.scaleToFit(size, rect) ?? 1;
    this.fitScale = this.scale;
    this.translateX = (rect.width - size.width * this.scale) / 2;
    this.translateY = (rect.height - size.height * this.scale) / 2;
    this.applyTransform();
  }

  private updateFitScale(): void {
    const size = this.contentSize();
    const scale = size && this.scaleToFit(size, this.container.getBoundingClientRect());
    if (scale !== undefined) {
      this.fitScale = scale;
    }
  }

  private scaleToFit(size: Size, rect: Size): number | undefined {
    const availableWidth = Math.max(1, rect.width - FIT_PADDING * 2);
    const availableHeight = Math.max(1, rect.height - FIT_PADDING * 2);
    const scale = Math.min(1, availableWidth / size.width, availableHeight / size.height);
    return Number.isFinite(scale) && scale > 0 ? scale : undefined;
  }

  private contentSize(): Size | undefined {
    const svg = this.content.querySelector("svg");
    if (!svg) {
      return undefined;
    }
    const width = Number.parseFloat(svg.getAttribute("width") ?? "");
    const height = Number.parseFloat(svg.getAttribute("height") ?? "");
    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  private pointInContainer(e: MouseEvent): { x: number; y: number } {
    const rect = this.container.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private applyTransform(): void {
    this.content.style.transform = `translate(${this.translateX}px, ${this.translateY}px) scale(${this.scale})`;
  }

  private saveState(): void {
    this.hasInteracted = true;
    this.storage.save(this.getState());
  }
}

function isValidState(state: PanZoomState): boolean {
  return (
    Number.isFinite(state.scale) &&
    state.scale > 0 &&
    Number.isFinite(state.translateX) &&
    Number.isFinite(state.translateY)
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
