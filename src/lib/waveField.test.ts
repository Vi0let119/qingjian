// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { RIPPLE_DURATION, WaveField } from "./waveField";

// 固定底图，只记录每帧绘制的曲线控制点，分辨自主流动与输入造成的形变。
function scene() {
  const canvas = document.createElement("canvas");
  const points: number[] = [];
  let draws = 0;
  const ctx = {
    canvas, setTransform() {}, clearRect() {}, moveTo() {}, lineTo() {}, stroke() { draws++; },
    beginPath() { points.length = 0; },
    quadraticCurveTo(x: number, y: number) { points.push(x, y); },
  };
  Object.defineProperty(canvas, "getContext", { value: () => ctx });
  canvas.getBoundingClientRect = () => new DOMRect(50, 30, 400, 300);
  let next: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { next = fn; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { next = undefined; });
  const field = new WaveField(canvas, { amplitudeX: 0, amplitudeY: 0, pointerTarget: canvas });
  const frame = (time: number) => {
    next?.(time);
    return [...points];
  };
  const move = (x: number, y: number) =>
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x + 50, clientY: y + 30 }));
  return { field, frame, move, draws: () => draws, running: () => !!next };
}

afterEach(() => vi.unstubAllGlobals());

describe("气泡背景交互", () => {
  it("144Hz 的帧时间戳下，每秒绘制 60 次波场", () => {
    const { field, frame, draws } = scene();
    try {
      for (let i = 0; i < 144; i++) frame(i * 1000 / 144);
      expect(draws()).toBe(60);
    } finally {
      field.destroy();
    }
  });

  it("点击推动波峰附近的线，涟漪结束后恢复", () => {
    const { field, frame } = scene();
    try {
      const base = frame(0);
      expect(base.length).toBeGreaterThan(0);
      field.pulse(200, 150, 0);
      const wave = frame(140);
      const changed = wave.filter((v, i) => v !== base[i]);
      expect(changed.length).toBeGreaterThan(0);
      expect(changed.length).toBeLessThan(base.length / 2);
      expect(frame(RIPPLE_DURATION + 1)).toEqual(base);
    } finally {
      field.destroy();
    }
  });

  it("指针扫过会改变线条，关闭动效后静止，销毁后不再请求帧", () => {
    const { field, frame, move, running } = scene();
    try {
      const base = frame(0);
      move(110, 110);
      frame(20);
      move(150, 145);
      expect(frame(40)).not.toEqual(base);
      field.setEnabled(false);
      move(170, 175);
      field.pulse(170, 175, 60);
      expect(running()).toBe(false);
      expect(frame(140)).toEqual(base);
      field.setEnabled(true);
      expect(running()).toBe(true);
      expect(frame(160)).toEqual(base);
    } finally {
      field.destroy();
    }
    expect(running()).toBe(false);
  });
});
