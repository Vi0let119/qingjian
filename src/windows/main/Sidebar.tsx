import { manageNote } from "./NoteActions";
// 左侧导航栏：应用头 + 笔记本树 + 底部植物点缀（M4 加入每日碎片入口）。
import { useRef, useState } from "react";
import { useNoteStore } from "../../stores/useNoteStore";
import { useWsMode } from "../../stores/useWsMode";
import { useFragmentStore } from "../../stores/useFragmentStore";
import { confirmAction } from "../../lib/confirm";
import { openSettingsWindow } from "./openSettings";
import {
  IconCalendar,
  IconChevronRight,
  IconGear,
  IconNotebook,
  IconPencil,
  IconPlus,
  IconSprout,
  IconTrash,
} from "../../components/common/icons";
import { useWheelScroll } from "../../lib/useWheelScroll";

/** 打开设置窗口（单例：已存在则聚焦；按当前主题传窗口效果） */


export function Sidebar() {
  const dailyBrowserOpen = useFragmentStore((s) => s.dailyBrowserOpen);
  const searchQuery = useFragmentStore((s) => s.searchQuery);
  const setSearchQuery = useFragmentStore((s) => s.setSearchQuery);
  // WebView2 滚轮接管
  const notebookListRef = useRef<HTMLElement>(null);
  useWheelScroll(notebookListRef);
  const notebooks = useNoteStore((s) => s.notebooks);
  const activeNotebook = useNoteStore((s) => s.activeNotebook);
  // 侧栏树：展开状态 + 各本笔记缓存 + 当前打开的标签
  const expandedNotebooks = useNoteStore((s) => s.expandedNotebooks);
  const notesByNotebook = useNoteStore((s) => s.notesByNotebook);
  const toggleNotebookExpanded = useNoteStore((s) => s.toggleNotebookExpanded);
  const openNote = useNoteStore((s) => s.openNote);
  const activeTabId = useNoteStore((s) => s.activeTabId);
  const createNotebook = useNoteStore((s) => s.createNotebook);
  const renameNotebook = useNoteStore((s) => s.renameNotebook);
  const deleteNotebook = useNoteStore((s) => s.deleteNotebook);

  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingName, setEditingName] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  const submitAdd = () => {
    const name = newName.trim();
    setNewName("");
    setAdding(false);
    if (name) void createNotebook(name);
  };

  const submitRename = (oldName: string) => {
    const name = editValue.trim();
    setEditingName(null);
    setEditValue("");
    if (name && name !== oldName) void renameNotebook(oldName, name);
  };

  return (
    <aside className="qj-sidebar">
      <header className="qj-sidebar-header">
        <span className="qj-logo">
          <svg className="qj-logo-leaf" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 19C2 7 14 6 21 3c0 12-5 19-16 16" fill="currentColor" />
            <path d="M3 22Q7 14 16 9" stroke="var(--qj-side)" fill="none" strokeWidth="1.5"/>
            <path d="M2 22l3-4" stroke="currentColor" />
          </svg>
          轻笺
        </span>
      </header>

      {/* 搜索：全局范围（中间栏移除后不再有"当前笔记本"的概念）。
          结果占用内容区，清空后回到原来那篇笔记。 */}
      <div className="qj-sidebar-search">
        <span className="qj-sidebar-search-icon" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4.5 4.5" />
          </svg>
        </span>
        <input
          className="qj-sidebar-search-input"
          placeholder="搜索全部笔记"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        {searchQuery && (
          <button
            type="button"
            className="qj-sidebar-search-clear"
            title="清空搜索"
            onClick={() => setSearchQuery("")}
          >
            ×
          </button>
        )}
      </div>

      {adding && (
        <div className="qj-sidebar-add-row">
          <input
            className="qj-input"
            autoFocus
            value={newName}
            placeholder="笔记本名称"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAdd();
              if (e.key === "Escape") {
                setAdding(false);
                setNewName("");
              }
            }}
          />
          <button type="button" className="qj-btn-primary" onClick={submitAdd}>
            确定
          </button>
        </div>
      )}

      <div className="qj-fragment-entry">
        <button
          type="button"
          className="qj-fragment-btn"
          title="打开一个新碎片窗口（可多开，内容自动并入当日记录）· 快捷键 Ctrl+F"
          onClick={() => void useFragmentStore.getState().newFragment()}
        >
          <span className="qj-fragment-btn-icon">
            <IconSprout size={14} />
          </span>
          <span className="qj-fragment-btn-label">新建碎片</span>
        </button>
        <button
          type="button"
          className={`qj-fragment-btn qj-fragment-btn-ghost${dailyBrowserOpen ? " is-active" : ""}`}
          title={dailyBrowserOpen ? "返回笔记模块" : "按日期浏览每日碎片"}
          onClick={() => useFragmentStore.getState().toggleDailyBrowser()}
        >
          <span className="qj-fragment-btn-icon">
            <IconCalendar size={14} />
          </span>
          {dailyBrowserOpen ? "返回笔记" : "每日碎片"}
        </button>
      </div>

      <div className="qj-nb-section-head">
        <span>笔记本</span>
        <button
          type="button"
          className="qj-nb-section-add"
          title="新建笔记本"
          onClick={() => setAdding((v) => !v)}
        >
          <IconPlus size={12} />
        </button>
      </div>

      <nav className="qj-notebook-list" ref={notebookListRef}>
        {notebooks.map((nb) => {
          const expanded = expandedNotebooks.includes(nb.name);
          const children = notesByNotebook[nb.name] ?? [];
          return (
          <div key={nb.name} className="qj-nb-group">
          <div
            className={`qj-notebook-item qj-ink-bar${nb.name === activeNotebook ? " is-active" : ""}${expanded ? " is-expanded" : ""}`}
            onMouseDown={() => {
              // 碎片浏览视图中点笔记本 → 直接回到笔记模块，无需先"返回笔记"
              useFragmentStore.getState().closeDailyBrowser();
              void toggleNotebookExpanded(nb.name);
            }}
          >
            {editingName === nb.name ? (
              <input
                className="qj-input qj-notebook-edit"
                autoFocus
                value={editValue}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={() => submitRename(nb.name)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitRename(nb.name);
                  if (e.key === "Escape") {
                    setEditingName(null);
                    setEditValue("");
                  }
                }}
              />
            ) : (
              <>
                {/* 展开箭头：不显示的话用户不知道笔记本可以点开 */}
                <span className="qj-nb-caret" aria-hidden="true">
                  <IconChevronRight size={11} />
                </span>
                <span className="qj-notebook-icon">
                  <IconNotebook size={16} />
                </span>
                <span className="qj-notebook-name">{nb.name}</span>
                <span className="qj-notebook-count">{nb.noteCount}</span>
                <span className="qj-notebook-actions" onMouseDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    title="重命名"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingName(nb.name);
                      setEditValue(nb.name);
                    }}
                  >
                    <IconPencil size={12} />
                  </button>
                  <button
                    type="button"
                    title="删除"
                    onClick={(e) => {
                      e.stopPropagation();
                      // Tauri WebView2 不支持 window.confirm，用自定义确认
                      confirmAction(`删除笔记本「${nb.name}」及其全部笔记？`, () =>
                        void deleteNotebook(nb.name)
                      );
                    }}
                  >
                    <IconTrash size={12} />
                  </button>
                </span>
              </>
            )}
          </div>
          {/* 展开后的笔记子项：点开笔记本就地显示它的笔记，
              不再需要中间那栏笔记列表 */}
          {expanded && (
            <ul className="qj-nb-children">
              {/* 空笔记本不用单独提示"还没有笔记"——下面那行"新建笔记"已经说明了一切 */}

              {children.map((n) => (
                <li key={n.fileName} className="qj-note-row"
                  onContextMenu={e => {e.preventDefault(); manageNote({notebook:nb.name, ...n});}}>
                  <button
                    type="button"
                    className={`qj-nb-note${activeTabId === `${nb.name}/${n.fileName}` ? " is-active" : ""}`}
                    title={n.title}
                    onKeyDown={e => {
                      if (e.key === "F2") {e.preventDefault(); manageNote({notebook:nb.name, ...n});}
                    }}
                    onClick={e => { if (e.detail === 0) {useFragmentStore.getState().showNotes(); openNote(nb.name, n.fileName);} }}
                    onMouseDown={e => {
                      if (e.button !== 0) return;
                      useFragmentStore.getState().showNotes();
                      openNote(nb.name, n.fileName);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" strokeWidth="1.6"
                      strokeLinejoin="round" fill="none" aria-hidden="true">
                      <path d="M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h5"/>
                    </svg>
                    <span className="qj-nb-note-title">{n.title}</span>
                  </button>
                  <button className="qj-note-more" type="button" title="重命名或删除笔记"
                    aria-label={"管理笔记 "+n.title} onClick={() => manageNote({notebook:nb.name, ...n})}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      {[3,8,13].map(x => <circle key={x} cx={x} cy="8" r="1.35"/>)}
                    </svg>
                  </button>
                </li>
              ))}
              {/* 就地新建：展开哪个本就在哪个本里建，
                  不用先回到顶部按钮，也不用先切选中 */}
              <li>
                <button
                  type="button"
                  className="qj-nb-note qj-nb-note-add"
                  title={`在「${nb.name}」新建笔记`}
                  onClick={() => {
                    useFragmentStore.getState().showNotes();
                    void useNoteStore.getState().createNoteIn(nb.name);
                  }}
                >
                  <IconPlus size={11} />
                  <span>新建笔记</span>
                </button>
              </li>
            </ul>
          )}
          </div>
          );
        })}
      </nav>

      <footer className="qj-sidebar-footer">
        <button type="button" className="qj-view-switch" onClick={() => {
          useFragmentStore.getState().showNotes();
          useWsMode.getState().setMode("bubble");
        }}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="8" cy="14" r="6"/><circle cx="17" cy="6" r="4"/><circle cx="19" cy="18" r="2.5"/>
          </svg>
          气泡视图
        </button>
        <button type="button" className="qj-sidebar-icon-btn" title="外观设置" aria-label="外观设置"
          onClick={() => void openSettingsWindow()}><IconGear size={18} /></button>
      </footer>
    </aside>
  );
}
