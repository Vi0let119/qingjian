import { useEffect, useRef } from "react";
import { manageNote } from "./NoteActions";
// 标签页条 + 编辑器区域。所有打开的标签编辑器保持挂载（隐藏非激活者）。
import { IconPlus, IconSprout } from "../../components/common/icons";
import { useFragmentStore } from "../../stores/useFragmentStore";
import { useNoteStore } from "../../stores/useNoteStore";
import { ModuleSurface } from "../../components/theme/ModuleSurface";
import { NoteEditorPane } from "./NoteEditorPane";

export function NoteTabs() {
  const openTabs = useNoteStore((s) => s.openTabs);
  const activeTabId = useNoteStore((s) => s.activeTabId);
  const activateTab = useNoteStore((s) => s.activateTab);
  const changingPaths = useNoteStore((s) => s.changingPaths);
  const closeTab = useNoteStore((s) => s.closeTab);

  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 仅移动标签栏，避免浏览器同步滚动外层窗口。
    const root = strip.current;
    const active = root?.querySelector<HTMLElement>(".is-active");
    if (!root || !active) return;
    const bounds=root.getBoundingClientRect(), rect=active.getBoundingClientRect();
    root.scrollLeft += Math.min(0,rect.left-bounds.left) + Math.max(0,rect.right-bounds.right);
  }, [activeTabId]);

  return (
    <div className="qj-tabs-root" ref={(el) => { if (el) el.inert = changingPaths; }}>
      <div className="qj-tabs-strip">
        <div className="qj-tab-scroll" ref={strip}>
        {openTabs.map((tab) => (
          <div
            key={tab.id}
            className={`qj-tab${tab.id === activeTabId ? " is-active" : ""}`}
            title={`${tab.notebook} / ${tab.title}`}
            onContextMenu={e => {e.preventDefault(); manageNote(tab);}}
            onMouseDown={e => {if (e.button === 0) activateTab(tab.id);}}
            onAuxClick={e => {if (e.button === 1) void closeTab(tab.id);}}
          >
            <button type="button" className="qj-tab-title" onClick={() => activateTab(tab.id)}
              onDoubleClick={() => manageNote(tab)}>{tab.title}</button>
            <button
              type="button"
              className="qj-tab-close"
              title="关闭标签 (Ctrl+W)"
              aria-label={"关闭 " + tab.title}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => void closeTab(tab.id)}
            >
              ×
            </button>
          </div>
        ))}
        <button className="qj-tab-tool" title="新建笔记" onClick={() => void useNoteStore.getState().createNote()}>
          <IconPlus size={16} />
        </button>
        </div>
        <button className="qj-tab-tool" title="新建碎片" onClick={() => void useFragmentStore.getState().newFragment()}>
          <IconSprout size={17} />
        </button>
      </div>
      <ModuleSurface module="editor" className="qj-tabs-body">
        {openTabs.length === 0 && (
          <div className="qj-empty">
            {/* 叶子用 currentColor：写死绿色的话，换到枯茶/克莱因蓝等主题时
                这片叶子还是绿的，跟整体配色打架 */}
            <svg className="qj-empty-leaf qj-leaf-float" viewBox="0 0 48 48" aria-hidden="true">
              <path
                d="M24 44 C 24 34 27 26 35 20 C 35 29 32 37 24 44 Z"
                fill="currentColor"
                opacity="0.5"
              />
              <path
                d="M24 44 C 24 36 21 30 14 26 C 15 34 19 40 24 44 Z"
                fill="currentColor"
                opacity="0.32"
              />
              <path
                d="M24 44 C 23 38 24 30 26 22"
                stroke="currentColor"
                strokeWidth="2"
                fill="none"
                strokeLinecap="round"
                opacity="0.38"
              />
            </svg>
            {/* 不重复放应用名：左上角已经有「轻笺」了，
                同一屏出现两次品牌名只会让人以为渲染重影 */}
            <p className="qj-empty-hint">选择左侧笔记开始书写，或新建一篇笔记。</p>
          </div>
        )}
        {openTabs.map((tab) => (
          <div
            key={tab.id}
            className="qj-tab-pane"
            style={{ display: tab.id === activeTabId ? "flex" : "none" }}
          >
            <NoteEditorPane tab={tab} />
          </div>
        ))}
      </ModuleSurface>
    </div>
  );
}
