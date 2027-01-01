import { afterEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "./autosave";

afterEach(() => { vi.useRealTimers(); });

describe("编辑器保存队列", () => {
  it("关闭时跳过防抖，等待正在进行的写入及其间产生的修改", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const write = vi.fn(async () => {}).mockReturnValueOnce(blocked);
    const status = vi.fn();
    const save = createAutosave(400, write, status);
    save.changed();
    const first = save.flush();
    save.changed();
    save.changed();
    await vi.advanceTimersByTimeAsync(500);
    const closing = save.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalledWith("saved");
    release();
    expect(await Promise.all([first, closing])).toEqual([true, true]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenLastCalledWith("saved");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("失败后即使没有继续输入也能重试，成功后不重复保存", async () => {
    const write = vi.fn(async () => {}).mockRejectedValueOnce(new Error("磁盘已满"));
    const save = createAutosave(500, write, vi.fn());
    save.changed();
    expect(await save.flush()).toBe(false);
    expect(await save.flush()).toBe(true);
    expect(await save.flush()).toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("连续输入合并成一次自动保存", async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    const save = createAutosave(500, write, vi.fn());
    save.changed();
    await vi.advanceTimersByTimeAsync(300);
    save.changed();
    await vi.advanceTimersByTimeAsync(499);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledOnce();
  });
});
