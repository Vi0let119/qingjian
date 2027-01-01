import { describe, expect, it } from "vitest";
import { pageCapacity, zoomAt, layoutBubbles, BUBBLE_VISUAL_SCALE, type BubbleItem } from "./BubbleCanvas";

function makeItems(sizes: number[]): BubbleItem[] {
  return sizes.map((size, i) => ({
    id: `b${i}`,
    title: `气泡 ${i}`,
    size,
    index: i,
  }));
}

/** 以实际渲染直径检查所有气泡对。 */
function minGapOk(placed: Array<{ x: number; y: number; size: number }>) {
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const need = ((a.size + b.size) / 2) * BUBBLE_VISUAL_SCALE;
      if (dist < need - 0.5) return { ok: false, pair: [i, j], dist, need };
    }
  }
  return { ok: true, pair: null, dist: 0, need: 0 };
}

describe("气泡排布", () => {
  it("单个气泡居中", () => {
    const out = layoutBubbles(makeItems([100]), { w: 1000, h: 600 });
    expect(out).toHaveLength(1);
    expect(out[0].x).toBe(500);
  });

  it("常规数量下气泡互不重叠", () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8]) {
      const sizes = Array.from({ length: n }, (_, i) => 90 + (i % 4) * 20);
      const out = layoutBubbles(makeItems(sizes), { w: 1100, h: 671 });
      const check = minGapOk(out);
      expect(check.ok, `n=${n} 出现重叠: ${JSON.stringify(check)}`).toBe(true);
    }
  });

  it("气泡不超出画布边界", () => {
    const sizes = Array.from({ length: 6 }, () => 150);
    const view = { w: 1100, h: 671 };
    const out = layoutBubbles(makeItems(sizes), view);
    for (const b of out) {
      expect(b.x - b.size / 2).toBeGreaterThanOrEqual(-1);
      expect(b.x + b.size / 2).toBeLessThanOrEqual(view.w + 1);
      expect(b.y - b.size / 2).toBeGreaterThanOrEqual(-1);
      expect(b.y + b.size / 2).toBeLessThanOrEqual(view.h + 1);
    }
  });

  it("最小窗口到宽屏内，满页和尾页均不重叠，标题留有空间", () => {
    for (const view of [{w:800,h:560},{w:1100,h:720},{w:1920,h:1080}]) {
      for(let n=1;n<=pageCapacity(view);n++) {
        const placed=layoutBubbles(makeItems(Array.from({length:n},(_,i)=>i%2?168:92)),view);
        expect(minGapOk(placed).ok).toBe(true);
        for (const b of placed) {
          expect(b.size).toBeGreaterThanOrEqual(84);
          expect(Math.abs(b.x-view.w/2)+b.size/2).toBeLessThanOrEqual(view.w/2-28);
          expect(Math.abs(b.y-view.h/2)+b.size/2).toBeLessThanOrEqual(view.h/2-64);
        }
      }
    }
  });

  it("连续缩放保持鼠标锚点并限制倍率", () => {
    let c={x:-23,y:52,z:1};
    for(const delta of [-120,-5000,80,4000]) {
      c=zoomAt(c,431,290,delta);
      expect((431-c.x)/c.z).toBeCloseTo(454);
      expect((290-c.y)/c.z).toBeCloseTo(238);
      expect(c.z).toBeGreaterThanOrEqual(.6);
      expect(c.z).toBeLessThanOrEqual(2);
    }
  });

  it("空列表返回空数组", () => {
    expect(layoutBubbles([], { w: 800, h: 600 })).toEqual([]);
  });

  // 回归：笔记层里只有 2 篇笔记时，环上只剩 1 颗，
  // "自己和自己"的弦长约束把半径推到 1057，scale 被压到 0.27，
  // 气泡变成 25px，标题文字整个看不见（用户实际报告过）。
  it("少量气泡不会被缩到读不清（2 篇笔记的笔记本）", () => {
    for (const n of [1, 2, 3, 4]) {
      const out = layoutBubbles(makeItems(Array.from({ length: n }, () => 92)), {
        w: 1100,
        h: 671,
      });
      for (const b of out) {
        expect(b.size, `n=${n} 气泡被过度压缩到 ${b.size}px`).toBeGreaterThanOrEqual(72);
      }
    }
  });

  it("2 个气泡不会退化成'一大一小'的中心+环绕布局", () => {
    const out = layoutBubbles(makeItems([92, 92]), { w: 1100, h: 671 });
    expect(out).toHaveLength(2);
    // 普通环形排布：两颗尺寸相同（中心布局会把第一颗放大 1.06 倍）
    expect(out[0].size).toBe(out[1].size);
  });
});
