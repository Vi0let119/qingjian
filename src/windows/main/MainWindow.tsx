// 主窗口：气泡、列表和书写视图共享同一组编辑器。
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useWindowSave } from "../../lib/useWindowSave";
import { useBubbleLayer } from "../../stores/useBubbleLayer";
import { NoteActions, manageNote } from "./NoteActions";
import { Sidebar } from "./Sidebar";
import { NoteTabs } from "./NoteTabs";
import { SearchResults } from "./SearchResults";
import { DailyBrowser } from "./DailyBrowser";
import { useNoteStore } from "../../stores/useNoteStore";
import { useFragmentStore } from "../../stores/useFragmentStore";
import { useWsMode } from "../../stores/useWsMode";
import type { BubbleOrigin } from "../../components/bubble/BubbleCanvas";
import { BubbleWorkspace } from "../../components/bubble/BubbleWorkspace";
import { ModuleSurface } from "../../components/theme/ModuleSurface";
import { Onboarding } from "./Onboarding";
import { openSettingsWindow } from "./openSettings";
import { IconGear } from "../../components/common/icons";

/**
 * 分栏拖拽：起始状态 → mousemove 增量更新 → mouseup 收尾。
 * collapsible：允许拖到阈值以下直接收起（宽度变 0）；从收起状态可重新拖出。
 */
function startDrag(
  e: ReactMouseEvent,
  current: number,
  min: number,
  max: number,
  setter: (w: number) => void,
  collapsible = false
) {
  e.preventDefault();
  const startX = e.clientX;
  const startW = current;
  const COLLAPSE_THRESHOLD = 120;
  const onMove = (ev: MouseEvent) => {
    const raw = startW + ev.clientX - startX;
    let w = Math.min(max, Math.max(startW === 0 ? 0 : min, raw));
    if (collapsible && raw < COLLAPSE_THRESHOLD) {
      w = 0; // 拖到最窄阈值以下 → 收起
    }
    setter(w);
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  document.body.style.userSelect = "none";
  document.body.style.cursor = "col-resize";
}

function Divider({
  left,
  onMouseDown,
  onDoubleClick,
}: {
  /** 悬浮位置：距左侧偏移（px），分隔条居中压在面板边界上 */
  left: number;
  onMouseDown: (e: ReactMouseEvent) => void;
  onDoubleClick?: () => void;
}) {
  return (
    <div
      className="qj-splitter"
      style={{ left: left - 3 }}
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
    />
  );
}

/** 展开笔记本时侧栏的最小宽度：169px 容不下笔记标题 */
const EXPANDED_SIDEBAR_W = 240;

export function MainWindow() {
  const init = useNoteStore((s) => s.init);
  const error = useNoteStore((s) => s.error);
  const dailyBrowserOpen = useFragmentStore((s) => s.dailyBrowserOpen);
  const fragError = useFragmentStore((s) => s.error);
  const wsMode = useWsMode((s) => s.mode);
  const setWsMode = useWsMode((s) => s.setMode);
  /** 气泡视图下点开笔记 → 切到书写视图（同一窗口内切换，不是新窗口） */
  const [writing, setWriting] = useState(false);

  // 编辑器立即打开。短暂保留原画布，让触点涟漪在纸面展开时继续绘制。
  const [origin, setOrigin] = useState<BubbleOrigin>();
  useEffect(() => {
    if (!origin) return;
    if (!writing) { setOrigin(undefined); return; }
    const timer = window.setTimeout(() => setOrigin(undefined), 540);
    return () => window.clearTimeout(timer);
  }, [writing, origin]);

  // 分栏宽度（用户可拖拽，localStorage 记忆）
  // 坑：localStorage 无记录时 getItem 返回 null，Number(null) === 0——
  // 若允许 0 会被误认为"收起"，导致全新用户笔记列表默认塌陷
  const [sidebarW, setSidebarW] = useState(() => {
    const raw = localStorage.getItem("qj-sidebar-w");
    if (raw === null) return 256;
    const v = Number(raw);
    return Number.isFinite(v) && v > 0 ? v : 224;
  });
  // 首次启动教程（仅显示一次）
  const [onboardingDone, setOnboardingDone] = useState(
    () => localStorage.getItem("qj-onboarding-done") !== null
  );
  useEffect(() => {
    localStorage.setItem("qj-sidebar-w", String(sidebarW));
  }, [sidebarW]);

  useEffect(() => {
    void init();
  }, [init]);

  // 快捷键：Ctrl+N 新建笔记 / Ctrl+F 新建碎片（F=Fragment）/
  //         Ctrl+Shift+N 新建碎片（兼容）/ Ctrl+S 立即落盘
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open],.qj-confirm-overlay")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "F2" || (mod && e.key.toLowerCase() === "w")) {
        const state = useNoteStore.getState();
        const tab = state.openTabs.find(t => t.id === state.activeTabId);
        const fragments = useFragmentStore.getState();
        if (!tab || fragments.dailyBrowserOpen || fragments.searchQuery.trim() ||
            (wsMode === "bubble" && !writing) || e.target instanceof HTMLInputElement) return;
        e.preventDefault();
        if (e.key === "F2") manageNote(tab);
        else if (!e.repeat) void state.closeTab(tab.id);
        return;
      }
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "n") {
        e.preventDefault();
        if (e.shiftKey) void useFragmentStore.getState().newFragment();
        else {
          const layer = useBubbleLayer.getState().layer;
          const notes = useNoteStore.getState();
          const create = wsMode === "bubble" && !writing && layer.kind === "notes"
            ? notes.createNoteIn(layer.notebook) : notes.createNote();
          void create.then(() => {
            if (useNoteStore.getState().error) return;
            useFragmentStore.getState().showNotes();
            if (wsMode === "bubble") setWriting(true);
          });
        }
      } else if (k === "f") {
        e.preventDefault();
        void useFragmentStore.getState().newFragment();
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && writing && !e.isComposing && !e.defaultPrevented && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        setWriting(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onEsc);
    };
  }, [writing, wsMode]);

  const flushAll = useNoteStore((s) => s.flushAll);
  useWindowSave(flushAll);

  const errorMsg = error ?? fragError;
  const clearError = () => {
    useNoteStore.setState({ error: null });
    useFragmentStore.setState({ error: null });
  };

  const hasExpanded = useNoteStore((s) => s.expandedNotebooks.length > 0);
  const searchQuery = useFragmentStore((s) => s.searchQuery);
  // 两栏：侧栏 + 内容区（笔记列表已并入侧栏）。
  // 有笔记本展开时侧栏加宽，否则 169px 宽不下"笔记标题"——
  // 展开出笔记后条目会翻倍，窄栏里标题只能被截成两三个字。
  const effectiveSidebarW = hasExpanded ? Math.max(sidebarW, EXPANDED_SIDEBAR_W) : sidebarW;
  const gridColumns = `${effectiveSidebarW}px 1fr`;

  const hasTabs = useNoteStore(s => !!s.openTabs.length);
  useEffect(() => { if (!hasTabs) setWriting(false); }, [hasTabs]);
  const bubble = wsMode === "bubble" && !dailyBrowserOpen && !writing;
  const fullPage = writing && !dailyBrowserOpen;
  const list = !bubble && !fullPage;
  const searching = list && !dailyBrowserOpen && !!searchQuery.trim();
  const hidden = bubble || dailyBrowserOpen || searching;

  // 切换视图只隐藏编辑器。失败时仍保留正文和撤销栈，返回时无需重新读盘。
  useEffect(() => {
    if (hidden) void flushAll();
  }, [hidden, flushAll]);

  return (
    <div
      className={bubble ? "qj-main qj-main-bubble" : fullPage ? "qj-main qj-main-writing" : "qj-main"}
      style={list ? { gridTemplateColumns: gridColumns } : undefined}
    >
      {bubble && <button type="button" className="qj-bubble-settings" title="外观设置"
        onClick={() => void openSettingsWindow()}><IconGear size={17}/> 设置</button>}
      {(bubble || (fullPage && origin)) && <BubbleWorkspace revealing={!bubble}
        onOpenNote={from => { setOrigin(from); setWriting(true); }} />}
      {bubble && (
        <button
          type="button"
          className="qj-view-switch"
          title="切换到列表视图"
          onClick={() => {
            useFragmentStore.getState().showNotes();
            setWsMode("list");
          }}
        >
          列表视图
        </button>
      )}
      {list && (
        <>
          <ModuleSurface module="sidebar" className="qj-main-sidebar qj-reveal qj-reveal-1">
            <Sidebar />
          </ModuleSurface>
          <Divider
            left={effectiveSidebarW}
            onMouseDown={(e) => startDrag(e, effectiveSidebarW, 160, 420, setSidebarW)}
          />
        </>
      )}
      <ModuleSurface
        module="tabs"
        className={fullPage ? "qj-writing-surface" : "qj-main-tabs qj-reveal qj-reveal-3"}
        style={hidden ? { display: "none" } : fullPage && origin ? {
          "--open-cover": origin.cover+"px",
          "--open-x": origin.x+"px", "--open-y": origin.y+"px", "--open-r": origin.radius+"px",
        } as React.CSSProperties : undefined}
      >
        <NoteTabs />
      </ModuleSurface>
      {dailyBrowserOpen && (
        <ModuleSurface module="tabs" className="qj-main-daily qj-reveal qj-reveal-2">
          <DailyBrowser />
        </ModuleSurface>
      )}
      {searching && (
        <ModuleSurface module="tabs" className="qj-main-tabs qj-reveal qj-reveal-3">
          <SearchResults />
        </ModuleSurface>
      )}
      {fullPage && (
        <div className="qj-writing-dock">
          <button
            type="button"
            className="qj-dock-btn"
            title="返回气泡视图 (Esc)"
            onClick={() => setWriting(false)}
          >
            ←
          </button>
          <span className="qj-dock-sep" aria-hidden="true" />
          <button
            type="button"
            className="qj-dock-btn"
            title="新建笔记 (Ctrl+N)"
            onClick={() => void useNoteStore.getState().createNote()}
          >
            ＋
          </button>
          <button
            type="button"
            className="qj-dock-btn"
            title="设置"
            onClick={() => void openSettingsWindow()}
          >
            <IconGear size={14} />
          </button>
        </div>
      )}
      <NoteActions />
      {errorMsg && (
        <div className="qj-error-bar" onClick={clearError}>
          {errorMsg}（点击关闭）
        </div>
      )}
      {!onboardingDone && (
        <Onboarding
          onDone={() => {
            localStorage.setItem("qj-onboarding-done", "1");
            setOnboardingDone(true);
          }}
        />
      )}
    </div>
  );
}
