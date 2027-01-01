// 主窗口状态：笔记本/笔记列表/打开标签页（内容本体由编辑器组件管理，store 只存元数据）。
import { create } from "zustand";
import { api, type NotebookInfo, type NoteMeta } from "../lib/api";

import type { Flush } from "../lib/autosave";
import { useBubbleLayer } from "./useBubbleLayer";

export interface NoteTab {
  /** `${notebook}/${fileName}` */
  id: string;
  notebook: string;
  fileName: string;
  title: string;
}

interface NoteStore {
  notebooks: NotebookInfo[];
  /** 当前选中的笔记本 */
  activeNotebook: string | null;
  openTabs: NoteTab[];
  activeTabId: string | null;
  /** 等待所有已挂载编辑器完成保存 */
  flushAll: Flush;
  changingPaths: boolean;
  error: string | null;
  /** 检索跳转请求：打开笔记后由编辑器在文档内按 query 查找定位 */
  pendingReveal: { notebook: string; fileName: string; query: string } | null;
  setPendingReveal: (r: { notebook: string; fileName: string; query: string } | null) => void;

  /** 侧栏树：笔记本名 → 该本下的笔记（展开时才加载） */
  notesByNotebook: Record<string, NoteMeta[]>;
  /** 已展开的笔记本（侧栏树用） */
  expandedNotebooks: string[];
  toggleNotebookExpanded: (name: string) => Promise<void>;
  loadNotebookNotes: (name: string) => Promise<void>;

  init: () => Promise<void>;
  selectNotebook: (name: string) => Promise<void>;
  createNotebook: (name: string) => Promise<void>;
  renameNotebook: (oldName: string, newName: string) => Promise<void>;
  deleteNotebook: (name: string) => Promise<void>;

  /** 在 activeNotebook 中新建笔记并打开 */
  createNote: () => Promise<void>;
  /** 在指定笔记本中新建笔记并打开（侧栏"在此新建"用） */
  createNoteIn: (notebook: string) => Promise<void>;
  /** 打开笔记为标签（已开则聚焦） */
  openNote: (notebook: string, fileName: string) => void;
  closeTab: (tabId: string) => Promise<void>;
  activateTab: (tabId: string) => void;
  renameNote: (notebook: string, fileName: string, newTitle: string) => Promise<void>;
  deleteNote: (notebook: string, fileName: string) => Promise<void>;
  markSaved: (tab: NoteTab, updatedAt: number) => void;
  registerFlush: (tabId: string, flush: Flush) => () => void;
}

function tabIdOf(notebook: string, fileName: string): string {
  return `${notebook}/${fileName}`;
}

const emptyNotes: NoteMeta[] = [];
export function selectActiveNotes(state: NoteStore) {
  return (state.activeNotebook && state.notesByNotebook[state.activeNotebook]) || emptyNotes;
}

export const useNoteStore = create<NoteStore>((set, get) => {
  // 编辑器按挂载周期注册。只保留最新实例，不把回调放入响应式状态。
  const saves = new Map<string, Flush>();
  const loads = new Map<string, symbol>();

  async function changePaths(operation: () => Promise<void>) {
    if (get().changingPaths) return;
    set({ changingPaths: true, error: null });
    try {
      // 删除会扫描其他文档的附件引用，先让所有已打开的文档落盘。
      if (await get().flushAll()) await operation();
      else set({ error: "有笔记尚未保存成功，文件操作已取消。请检查后重试。" });
    } catch (e) {
      set({ error: String(e) });
    } finally {
      set({ changingPaths: false });
    }
  }

  function withoutTabs(remove: (t: NoteTab) => boolean) {
    const { openTabs, activeTabId, activeNotebook, pendingReveal } = get();
    const next = openTabs.filter((t) => !remove(t));
    const active = next.find(t => t.id === activeTabId) ?? next[next.length - 1];
    return {
      openTabs: next,
      activeTabId: active?.id ?? null,
      activeNotebook: active?.notebook ?? activeNotebook,
      pendingReveal: pendingReveal && openTabs.some(t => remove(t) &&
        t.notebook === pendingReveal.notebook && t.fileName === pendingReveal.fileName) ? null : pendingReveal,
    };
  }

  return {
    notebooks: [],
    activeNotebook: null,
    openTabs: [],
    activeTabId: null,
    changingPaths: false,
    flushAll: async () => {
      const results = await Promise.all(Array.from(saves.values(), (flush) => flush()));
      return results.every(Boolean);
    },
    error: null,
    pendingReveal: null,
    setPendingReveal: (r) => set({ pendingReveal: r }),
    notesByNotebook: {},
    expandedNotebooks: [],

    /** 侧栏树展开/收起：展开时按需加载该本的笔记 */
    toggleNotebookExpanded: async (name) => {
      const { expandedNotebooks, activeNotebook } = get();
      if (activeNotebook === name && expandedNotebooks.includes(name)) {
        set({ expandedNotebooks: expandedNotebooks.filter((n) => n !== name) });
        return;
      }
      set({
        activeNotebook: name,
        expandedNotebooks: expandedNotebooks.includes(name) ? expandedNotebooks : [...expandedNotebooks, name],
      });
      await get().loadNotebookNotes(name);
    },

    // 一个笔记本只有一份列表，后发请求优先。改名和删除会让旧请求失效。
    loadNotebookNotes: async (name) => {
      const request = Symbol();
      loads.set(name, request);
      try {
        const notes = await api.listNotes(name);
        if (loads.get(name) !== request) return;
        set((state) => ({
          notesByNotebook: { ...state.notesByNotebook, [name]: notes },
          notebooks: state.notebooks.map((n) => n.name === name ? { ...n, noteCount: notes.length } : n),
        }));
      } catch (e) {
        if (loads.get(name) === request) set({ error: String(e) });
      } finally {
        if (loads.get(name) === request) loads.delete(name);
      }
    },

    init: async () => {
      try {
        const notebooks = await api.listNotebooks();
        const previous = get().activeNotebook;
        const active = notebooks.find((n) => n.name === previous)?.name ?? notebooks[0]?.name ?? null;
        set({ notebooks, activeNotebook: active, error: null });
        if (active) await get().selectNotebook(active);
      } catch (e) {
        set({ error: String(e) });
      }
    },

    selectNotebook: async (name) => {
      set({ activeNotebook: name });
      await get().loadNotebookNotes(name);
    },

    createNotebook: async (name) => {
      try {
        set({ error: null });
        await api.createNotebook(name);
        await get().init();
      } catch (e) {
        set({ error: String(e) });
      }
    },

    renameNotebook: (oldName, newName) => changePaths(async () => {
      const name = await api.renameNotebook(oldName, newName);
      loads.delete(oldName);
      const { notebooks, activeNotebook, openTabs, activeTabId, expandedNotebooks, pendingReveal } = get();
      const notesByNotebook = { ...get().notesByNotebook };
      if (notesByNotebook[oldName]) notesByNotebook[name] = notesByNotebook[oldName];
      delete notesByNotebook[oldName];
      const nextTabs = openTabs.map((t) => t.notebook === oldName
        ? { ...t, notebook: name, id: tabIdOf(name, t.fileName) } : t);
      const layer = useBubbleLayer.getState();
      if (layer.layer.kind === "notes" && layer.layer.notebook === oldName) layer.openNotes(name);
      set({
        notebooks: notebooks.map((n) => n.name === oldName ? { ...n, name } : n),
        activeNotebook: activeNotebook === oldName ? name : activeNotebook,
        openTabs: nextTabs,
        activeTabId: nextTabs[openTabs.findIndex((t) => t.id === activeTabId)]?.id ?? null,
        expandedNotebooks: expandedNotebooks.map((n) => n === oldName ? name : n),
        pendingReveal: pendingReveal?.notebook === oldName ? { ...pendingReveal, notebook: name } : pendingReveal,
        notesByNotebook,
      });
      await get().loadNotebookNotes(name);
    }),

    deleteNotebook: (name) => changePaths(async () => {
      await api.deleteNotebook(name);
      loads.delete(name);
      const { activeNotebook, expandedNotebooks, pendingReveal } = get();
      const notebooks = get().notebooks.filter((n) => n.name !== name);
      const notesByNotebook = { ...get().notesByNotebook };
      delete notesByNotebook[name];
      const layer = useBubbleLayer.getState();
      if (layer.layer.kind === "notes" && layer.layer.notebook === name) layer.back();
      const remaining = withoutTabs((t) => t.notebook === name);
      const active = remaining.activeTabId ? remaining.activeNotebook :
        activeNotebook === name ? notebooks[0]?.name ?? null : activeNotebook;
      set({
        ...remaining,
        notebooks, notesByNotebook, activeNotebook: active,
        expandedNotebooks: expandedNotebooks.filter((n) => n !== name),
        pendingReveal: pendingReveal?.notebook === name ? null : pendingReveal,
      });
      if (active && active !== activeNotebook) await get().loadNotebookNotes(active);
    }),

    createNote: async () => {
      // 兜底：初始化未完成/无选中笔记本时退回默认笔记本，并记录便于排查
      await get().createNoteIn(get().activeNotebook ?? "inbox");
    },

    createNoteIn: async (notebook) => {
      try {
        if (get().changingPaths) return;
        set({ error: null });
        const meta = await api.createNote(notebook);
        await get().selectNotebook(notebook);
        // 侧栏树里把所在笔记本展开，否则新建的笔记藏在折叠的本子里看不见
        if (!get().expandedNotebooks.includes(notebook)) {
          set({ expandedNotebooks: [...get().expandedNotebooks, notebook] });
        }
        get().openNote(notebook, meta.fileName);
      } catch (e) {
        console.error("[qj] 新建笔记失败:", e);
        set({ error: String(e) });
      }
    },

    openNote: (notebook, fileName) => {
      if (get().changingPaths) return;
      const { openTabs } = get();
      const id = tabIdOf(notebook, fileName);
      const existing = openTabs.find((t) => t.id === id);
      if (existing) {
        get().activateTab(id);
        return;
      }
      const meta = get().notesByNotebook[notebook]?.find((n) => n.fileName === fileName);
      const tab: NoteTab = {
        id,
        notebook,
        fileName,
        title: meta?.title ?? fileName.replace(/\.md$/, ""),
      };
      set({ openTabs: [...openTabs, tab] });
      get().activateTab(id);
    },

    closeTab: async (id) => {
      const flush = saves.get(id);
      if (flush && !(await flush())) {
        set({ error: "笔记未能保存，已保留标签。请按 Ctrl+S 重试。" });
        return;
      }
      set(withoutTabs((t) => t.id === id));
    },

    activateTab: (id) => {
      const { activeTabId, openTabs } = get();
      const tab = openTabs.find((t) => t.id === id);
      if (!tab) return;
      if (activeTabId && activeTabId !== id) void saves.get(activeTabId)?.();
      set({ activeTabId: id, activeNotebook: tab.notebook });
    },

    renameNote: (notebook, fileName, newTitle) => changePaths(async () => {
      const meta = await api.renameNote(notebook, fileName, newTitle);
      const oldId = tabIdOf(notebook, fileName);
      const id = tabIdOf(notebook, meta.fileName);
      const { openTabs, activeTabId, pendingReveal } = get();
      set({
        pendingReveal: pendingReveal?.notebook === notebook && pendingReveal.fileName === fileName
          ? { ...pendingReveal, fileName: meta.fileName } : pendingReveal,
        openTabs: openTabs.map((t) => t.id === oldId
          ? { ...t, fileName: meta.fileName, title: meta.title, id } : t),
        activeTabId: activeTabId === oldId ? id : activeTabId,
      });
      await get().loadNotebookNotes(notebook);
    }),

    deleteNote: (notebook, fileName) => changePaths(async () => {
      await api.deleteNote(notebook, fileName);
      set(withoutTabs((t) => t.id === tabIdOf(notebook, fileName)));
      await get().loadNotebookNotes(notebook);
    }),

    markSaved: ({ notebook, fileName }, updatedAt) => {
      const cache = get().notesByNotebook;
      const notes = cache[notebook];
      if (!notes || !notes.some((n) => n.fileName === fileName)) return;
      const next = notes.map((n) => n.fileName === fileName ? { ...n, updatedAt } : n);
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      set({ notesByNotebook: { ...cache, [notebook]: next } });
    },

    registerFlush: (id, flush) => {
      saves.set(id, flush);
      return () => { if (saves.get(id) === flush) saves.delete(id); };
    },
  };
});
