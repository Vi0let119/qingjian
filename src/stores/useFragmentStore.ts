// 碎片模块状态：碎片窗口会话 + 主窗口"每日碎片"浏览视图。
import { create } from "zustand";
import { api } from "../lib/api";

interface FragmentStore {
  /** 主窗口：每日碎片浏览器开关 */
  dailyBrowserOpen: boolean;
  openDailyBrowser: () => void;
  closeDailyBrowser: () => void;
  /** 切换（侧栏按钮用：进入/返回） */
  toggleDailyBrowser: () => void;

  /** 侧栏搜索词：非空时内容区显示搜索结果，清空后回到原笔记 */
  showNotes: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;

  error: string | null;

  /** 新建碎片窗口（可多开；重复点击各开一个） */
  newFragment: () => Promise<void>;
}

export const useFragmentStore = create<FragmentStore>((set) => ({
  dailyBrowserOpen: false,
  openDailyBrowser: () => set({ dailyBrowserOpen: true }),
  closeDailyBrowser: () => set({ dailyBrowserOpen: false }),
  toggleDailyBrowser: () => set((s) => ({ dailyBrowserOpen: !s.dailyBrowserOpen })),

  searchQuery: "",
  showNotes: () => set({ dailyBrowserOpen: false, searchQuery: "" }),
  setSearchQuery: (q) => set({ searchQuery: q, dailyBrowserOpen: false }),

  error: null,

  newFragment: async () => {
    try {
      await api.newFragment();
      set({ error: null });
    } catch (e) {
      set({ error: String(e) });
    }
  },
}));
