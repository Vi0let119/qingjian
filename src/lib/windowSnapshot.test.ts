import { describe, it, expect, vi } from "vitest";
import { watchSnapshot } from "./windowSnapshot";
import { listen } from "@tauri-apps/api/event";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

describe("窗口订阅", () => {
  it("监听就绪才读取，迟到的初始快照不会覆盖较新的广播", async () => {
    let release!: (value: number) => void;
    const read = vi.fn(() => new Promise<number>((resolve) => { release = resolve; }));
    const apply = vi.fn();
    const off = vi.fn();
    vi.mocked(listen).mockResolvedValueOnce(off);
    const stop = watchSnapshot("changed", read, apply);
    expect(read).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    const send = vi.mocked(listen).mock.calls[0][1];
    send({ event: "changed", id: 1, payload: 2 });
    release(1);
    await Promise.resolve();
    expect(apply.mock.calls).toEqual([[2]]);
    stop();
    send({ event: "changed", id: 1, payload: 3 });
    expect(apply).toHaveBeenCalledOnce();
    expect(off).toHaveBeenCalledOnce();
  });

  it("注册完成前组件卸载时释放监听器", async () => {
    const off = vi.fn();
    const read = vi.fn();
    vi.mocked(listen).mockResolvedValueOnce(off);
    const stop = watchSnapshot("changed", read, vi.fn());
    stop();
    await Promise.resolve();
    expect(off).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
  });
});
