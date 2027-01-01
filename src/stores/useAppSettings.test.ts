import { describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { useAppSettings } from "./useAppSettings";

vi.mock("../lib/api", () => ({ api: { settingsSet: vi.fn() } }));

describe("通用设置队列", () => {
  it("快速改动多个滑杆后立即关窗，合并写入且只传修改的波纹字段", async () => {
    const { change, flush, receive } = useAppSettings.getState();
    receive({ bubbleWave: { speed: 2 } });
    change({ lineSpacing: 1.2 });
    change({ bubbleWave: { amplitude: 16 } });
    change({ bubbleWave: { columnGap: 18 } });
    change({ uiFontScale: 1.1 });
    await flush();
    expect(api.settingsSet).toHaveBeenCalledOnce();
    expect(api.settingsSet).toHaveBeenCalledWith({
      uiFontScale: 1.1, lineSpacing: 1.2, bubbleWave: { amplitude: 16, columnGap: 18 },
    });
    expect(useAppSettings.getState().wave.speed).toBe(2);
  });

  it("写盘过程中收到旧值不会覆盖正在拖动的滑杆，失败后可重试", async () => {
    const { change, flush, receive } = useAppSettings.getState();
    let fail!: (e: Error) => void;
    vi.mocked(api.settingsSet).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    change({ bubbleWave: { speed: 1, enabled: false } });
    const saving = flush();
    change({ bubbleWave: { speed: 2 } });
    receive({ uiFontScale: 1.3, bubbleWave: { speed: 0 } });
    expect(useAppSettings.getState().wave.speed).toBe(2);
    expect(useAppSettings.getState().settings?.uiFontScale).toBe(1.3);
    fail(new Error("被占用"));
    expect(await saving).toBe(false);
    expect(await flush()).toBe(true);
    expect(api.settingsSet).toHaveBeenLastCalledWith({ bubbleWave: { speed: 2, enabled: false } });
    expect(useAppSettings.getState().error).toBeNull();
  });
});
