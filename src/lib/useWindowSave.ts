import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Flush } from "./autosave";

/** Tauri 等待 onCloseRequested 的 Promise，成功后由框架销毁窗口。 */
export function useWindowSave(flush: Flush) {
  useEffect(() => {
    let disposed = false;
    let closing = false;
    let unlisten: (() => void) | undefined;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void flush();
      }
    };
    window.addEventListener("keydown", onKey);
    void getCurrentWindow().onCloseRequested(async (event) => {
      // StrictMode 可能在监听器注册完成前卸载第一轮 effect。
      if (disposed || closing) {
        event.preventDefault();
        return;
      }
      closing = true;
      // 某一标签仍在写盘时，避免在已经完成保存的其他标签中产生新输入。
      const root = document.getElementById("root");
      if (root) root.inert = true;
      let saved = false;
      try {
        saved = await flush();
      } catch (e) {
        console.error("窗口保存失败", e);
      } finally {
        if (!saved) {
          event.preventDefault();
          closing = false;
          if (root) root.inert = false;
        }
      }
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [flush]);
}
