import { listen } from "@tauri-apps/api/event";

/** 先订阅再读快照。订阅之后收到的完整广播优先于可能迟到的初始读取。 */
export function watchSnapshot<T>(
  event: string,
  read: () => Promise<T>,
  apply: (snapshot: T) => void,
  onError: (error: unknown) => void = console.error
) {
  let disposed = false;
  let received = false;
  let off: (() => void) | undefined;

  async function start() {
    try {
      off = await listen<T>(event, ({ payload }) => {
        if (disposed) return;
        received = true;
        apply(payload);
      });
    } catch (e) {
      if (!disposed) console.error("窗口事件订阅失败", event, e);
    }
    if (disposed) {
      off?.();
      return;
    }
    try {
      const snapshot = await read();
      if (!disposed && !received) apply(snapshot);
    } catch (e) {
      if (!disposed && !received) onError(e);
    }
  }

  void start();
  return () => {
    disposed = true;
    off?.();
  };
}
