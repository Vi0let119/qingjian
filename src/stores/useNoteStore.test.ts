import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { useBubbleLayer } from "./useBubbleLayer";
import { useNoteStore, selectActiveNotes } from "./useNoteStore";

vi.mock("../lib/api", () => ({
  api: {
    listNotes: vi.fn(),
    renameNotebook: vi.fn(),
    renameNote: vi.fn(),
    deleteNotebook: vi.fn(),
    deleteNote: vi.fn(),
  },
}));

const get = useNoteStore.getState;
const sample = { title: "文章", fileName: "文章.md", createdAt: 1, updatedAt: 2 };
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((off) => off());
  useNoteStore.setState(useNoteStore.getInitialState(), true);
  useBubbleLayer.getState().reset();
  vi.resetAllMocks();
});

describe("笔记和标签生命周期", () => {
  it("保存后列表和气泡共用最新的时间与排序，其他笔记本的同名文件不变", () => {
    const later = { ...sample, updatedAt: 10, fileName: "其他.md" };
    useNoteStore.setState({ notesByNotebook: { 一: [later, sample], 二: [sample] } });
    get().openNote("一", sample.fileName);
    get().markSaved(get().openTabs[0], 20);
    expect(selectActiveNotes(get())[0]).toEqual({ ...sample, updatedAt: 20 });
    expect(get().notesByNotebook["二"][0].updatedAt).toBe(2);
  });

  it("改名等待保存，使用磁盘实际名称同步树、标签、检索和气泡层", async () => {
    vi.mocked(api.renameNotebook).mockResolvedValue("新_名");
    vi.mocked(api.listNotes).mockResolvedValue([sample]);
    await get().toggleNotebookExpanded("旧");
    get().openNote("旧", sample.fileName);
    get().setPendingReveal({ notebook: "旧", fileName: sample.fileName, query: "文" });
    useBubbleLayer.getState().openNotes("旧");
    let release!: (ok: boolean) => void;
    cleanups.push(get().registerFlush("旧/文章.md", () => new Promise((resolve) => { release = resolve; })));
    const rename = get().renameNotebook("旧", "新/名");
    expect(api.renameNotebook).not.toHaveBeenCalled();
    release(true);
    await rename;
    expect(get().activeTabId).toBe("新_名/文章.md");
    expect(get().openTabs[0].id).toBe(get().activeTabId);
    expect(get().expandedNotebooks).toEqual(["新_名"]);
    expect(get().notesByNotebook).toEqual({ 新_名: [sample] });
    expect(get().pendingReveal?.notebook).toBe("新_名");
    expect(useBubbleLayer.getState().layer).toEqual({ kind: "notes", notebook: "新_名" });
  });

  it("保存失败时保留原标签并阻止文件操作，过期清理不能注销新编辑器", async () => {
    get().openNote("本", sample.fileName);
    const id = get().activeTabId!;
    const unbindOld = get().registerFlush(id, async () => true);
    const off = get().registerFlush(id, async () => false);
    unbindOld();
    await get().closeTab(id);
    await get().deleteNote("本", sample.fileName);
    await get().renameNotebook("本", "另一本");
    expect(api.deleteNote).not.toHaveBeenCalled();
    expect(api.renameNotebook).not.toHaveBeenCalled();
    expect(get().activeTabId).toBe(id);
    expect(get().changingPaths).toBe(false);
    off();
    await get().closeTab(id);
    expect(get().openTabs).toEqual([]);
  });

  it("笔记改名同步定位请求，删除后回到另一本的活动标签", async () => {
    const meta={...sample,fileName:"新标题.md",title:"新标题"};
    vi.mocked(api.renameNote).mockResolvedValue(meta);
    vi.mocked(api.listNotes).mockResolvedValueOnce([meta]).mockResolvedValueOnce([]);
    get().openNote("甲",sample.fileName);
    get().openNote("乙",sample.fileName);
    get().setPendingReveal({notebook:"乙",fileName:sample.fileName,query:"文"});
    await get().renameNote("乙",sample.fileName,meta.title);
    expect(get().activeTabId).toEqual("乙/新标题.md");
    expect(get().pendingReveal?.fileName).toBe(meta.fileName);
    await get().deleteNote("乙",meta.fileName);
    expect(get().pendingReveal).toBeNull();
    expect(get().activeNotebook).toBe("甲");
    expect(get().activeTabId).toEqual("甲/文章.md");
    expect(get().openTabs).toHaveLength(1);
  });

  it("改名冲突不改变原标签", async () => {
    vi.mocked(api.renameNote).mockRejectedValue(new Error("同名笔记已存在"));
    get().openNote("甲",sample.fileName);
    await get().renameNote("甲",sample.fileName,"冲突");
    expect(get().activeTabId).toEqual("甲/文章.md");
    expect(get().error).toContain("同名笔记");
    expect(get().changingPaths).toBe(false);
  });

  it("只接受每个笔记本最后一次加载的结果，切换时不串本", async () => {
    let finish!: (notes: typeof sample[]) => void;
    vi.mocked(api.listNotes).mockImplementationOnce(() => new Promise((r) => { finish = r; }))
      .mockResolvedValueOnce([sample]).mockResolvedValueOnce([]);
    useNoteStore.setState({ notebooks: [{ name: "一", noteCount: 0 }] });
    const old = get().selectNotebook("一");
    await get().selectNotebook("一");
    finish([]);
    await old;
    expect(selectActiveNotes(get())).toEqual([sample]);
    expect(get().notebooks[0].noteCount).toBe(1);
    const next = get().selectNotebook("二");
    expect(selectActiveNotes(get())).toEqual([]);
    await next;
    expect(get().notesByNotebook["一"]).toEqual([sample]);
  });

  it("删除其他笔记本时保留活动标签，迟到的响应不能恢复旧缓存", async () => {
    let finish!: (notes: typeof sample[]) => void;
    vi.mocked(api.listNotes).mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const old = get().toggleNotebookExpanded("旧");
    get().openNote("一", sample.fileName);
    get().openNote("旧", sample.fileName);
    get().openNote("二", sample.fileName);
    await get().deleteNotebook("旧");
    finish([sample]);
    await old;
    expect(get().activeTabId).toBe("二/文章.md");
    expect(get().expandedNotebooks).toEqual([]);
    expect(get().notesByNotebook).toEqual({});
  });
});
