import { useCallback, useEffect } from "react";
import { manageNote, newNotebook } from "../../windows/main/NoteActions";
import { BubbleCanvas, type BubbleItem, type BubbleOrigin } from "./BubbleCanvas";
import { useNoteStore } from "../../stores/useNoteStore";
import { useBubbleLayer, type BubbleLayer } from "../../stores/useBubbleLayer";
import { IconChevronLeft, IconPlus } from "../common/icons";

/** 由内容量推导气泡直径，限制在可读范围内。
 * 基准调小（96 起），因为环形排布时 5 个以上大气泡会互相挤压。 */
export function bubbleSizeFor(weight: number): number {
  const base = 92;
  const k = 14;
  return Math.round(Math.min(168, Math.max(84, base + Math.sqrt(Math.max(0, weight)) * k)));
}

/** 相对时间：气泡副标题用 */
export function relativeTime(timestampMs: number): string {
  if (!timestampMs) return "";
  const secs = timestampMs / 1000;
  const now = Date.now() / 1000;
  const d = now - secs;
  if (d < 90) return "刚刚";
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)} 天前`;
  const dt = new Date(secs * 1000);
  return `${dt.getMonth() + 1}月${dt.getDate()}日`;
}

export type { BubbleLayer };

interface BubbleWorkspaceProps {
  /** 从气泡层进入书写层时的回调（由外层切换到编辑器） */
  onOpenNote: (origin?: BubbleOrigin) => void;
  revealing?: boolean;
  /** 外部（如搜索/列表）要求直接聚焦某篇笔记 */
  focusNotebook?: string | null;
}

export function BubbleWorkspace({ onOpenNote, focusNotebook, revealing = false }: BubbleWorkspaceProps) {
  const notebooks = useNoteStore((s) => s.notebooks);
  const activeNotebook = useNoteStore((s) => s.activeNotebook);
  const selectNotebook = useNoteStore((s) => s.selectNotebook);
  const createNoteIn = useNoteStore((s) => s.createNoteIn);

  // 层级提升到 store：书写视图会卸载本组件，本地 state 会丢
  const layer = useBubbleLayer((s) => s.layer);
  const notes = useNoteStore((s) => layer.kind === "notes" ? s.notesByNotebook[layer.notebook] : undefined);
  const openNotes = useBubbleLayer((s) => s.openNotes);
  const resetLayer = useBubbleLayer((s) => s.back);
  // 兼容原有代码里的 setLayer 调用形态
  const setLayer = useCallback(
    (next: BubbleLayer) => {
      if (next.kind === "notes") openNotes(next.notebook);
      else resetLayer();
    },
    [openNotes, resetLayer]
  );
  // 外部要求聚焦某个笔记本（例如搜索命中）
  useEffect(() => {
    if (focusNotebook) setLayer({ kind: "notes", notebook: focusNotebook });
  }, [focusNotebook, setLayer]);

  const notebookItems: BubbleItem[] = notebooks.map((nb, i) => ({
    id: nb.name,
    title: nb.name,
    meta: nb.noteCount+" 篇",
    size: bubbleSizeFor(nb.noteCount),
    ghost: nb.noteCount === 0,
    index: i,
  }));

  const noteItems: BubbleItem[] = (notes ?? []).map((n, i) => ({
    id: n.fileName,
    title: n.title,
    size: bubbleSizeFor(0),
    meta: relativeTime(n.updatedAt),
    index: i,
  }));

  // 布局会把第一个气泡放在正中心：中心应该留给内容最多的那颗，
  // 空笔记本排在最后。
  const orderedNotebooks = [...notebookItems].sort((a, b) => {
    if (a.ghost !== b.ghost) return a.ghost ? 1 : -1;
    return b.size - a.size;
  });

  const back = useCallback(() => {
    setLayer({ kind: "notebooks" });
  }, [setLayer]);

  // Esc 返回上层
  useEffect(() => {
    if (revealing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && layer.kind === "notes" && !e.isComposing && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layer, back, revealing]);

  const handleOpen = (item: BubbleItem, origin?: BubbleOrigin) => {
    if (layer.kind === "notebooks") {
      openNotes(item.id);
      void selectNotebook(item.id);
    } else {
      useNoteStore.getState().openNote(layer.notebook, item.id);
      onOpenNote(origin);
    }
  };

  const notebookName =
    layer.kind === "notes" ? layer.notebook : (activeNotebook ?? "");

  return (
    <div className="qj-bubble-workspace" ref={el => { if (el) el.inert = revealing; }}>
      {/* 面包屑：层级唯一的导航锚点 */}
      <header className="qj-bubble-crumbs">
        <button
          type="button"
          className="qj-crumb"
          onClick={() => {
            if (layer.kind === "notes") back();
          }}
          disabled={layer.kind === "notebooks"}
          title={layer.kind === "notes" ? "返回全部笔记本 (Esc)" : undefined}
        >
          {layer.kind === "notes" && <IconChevronLeft size={13} />}
          全部笔记本
        </button>
        {layer.kind === "notes" && (
          <>
            <span className="qj-crumb-sep" aria-hidden="true">
              /
            </span>
            <span className="qj-crumb is-current">{notebookName}</span>
          </>
        )}
        <span className="qj-crumbs-spacer" />
        <button
          type="button"
          className="qj-crumb-action"
          onClick={() => {
            if (layer.kind === "notes") {
              void createNoteIn(layer.notebook).then(() => {
                const state = useNoteStore.getState();
                const tab = state.openTabs.find((t) => t.id === state.activeTabId);
                if (tab && !state.error) onOpenNote();
              });
            }
            else newNotebook();
          }}
          title={layer.kind === "notes" ? "在本笔记本新建笔记" : "新建笔记本"}
        >
          <IconPlus size={13} />
          {layer.kind === "notes" ? "新建笔记" : "新建笔记本"}
        </button>
      </header>

      <BubbleCanvas
        layerKey={layer.kind === "notebooks" ? "nb" : `notes:${layer.notebook}`}
        items={layer.kind === "notebooks" ? orderedNotebooks : noteItems}
        onOpen={handleOpen}
        onManage={layer.kind === "notes" ? item => manageNote({
          notebook:layer.notebook, fileName:item.id, title:item.title
        }) : undefined}
        emptyHint={
          layer.kind === "notebooks" ? (
            <>还没有笔记本，点右上角「新建笔记本」开始</>
          ) : (
            <>这个笔记本还没有笔记，点右上角「新建笔记」写下第一段</>
          )
        }
      />

    </div>
  );
}
