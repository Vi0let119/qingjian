import { debounce } from "./debounce";

export type SaveStatus = "clean" | "dirty" | "saving" | "saved" | "error";
export type Flush = () => Promise<boolean>;
export type RegisterFlush = (flush: Flush) => () => void;

/** 同一文档只允许一次写入。flush 等到本轮编辑都已落盘，失败时保留重试资格。 */
export function createAutosave(
  delay: number,
  write: () => Promise<void>,
  report: (status: SaveStatus, error?: unknown) => void
) {
  let dirty = false;
  let running: Promise<boolean> | undefined;
  const schedule = debounce(() => void flush(), delay);

  async function drain() {
    while (dirty) {
      dirty = false;
      schedule.cancel();
      report("saving");
      try {
        await write();
      } catch (error) {
        dirty = true;
        report("error", error);
        return false;
      }
    }
    report("saved");
    return true;
  }

  function flush(): Promise<boolean> {
    if (running) return running;
    if (!dirty) return Promise.resolve(true);
    running = drain().finally(() => { running = undefined; });
    return running;
  }

  function changed() {
    dirty = true;
    report("dirty");
    schedule();
  }

  return { changed, flush };
}
