// 编辑器工具栏：加粗/斜体/下划线 + 字号下拉 + 插图（compact 模式隐藏字号下拉）。
import { useThemeStore } from "../../stores/useThemeStore";
import { resolveAppearance } from "../../lib/appearance";
import { useCallback } from "react";
import type { Editor } from "@tiptap/core";
import { FONT_SIZE_LEVELS, type FontSizeLevel } from "./extensions/fontSize";
import { IconBold, IconImage, IconItalic, IconUnderline } from "../common/icons";

export interface MenuBarProps {
  editor: Editor;
  compact?: boolean;
  onInsertImage?: () => void;
}

export function MenuBar({ editor, compact = false, onInsertImage }: MenuBarProps) {
  const bodySize = useThemeStore(s => s.config ? resolveAppearance(s.config).bodySize : 18);
  // 用 render 期间重渲染跟踪选区变化（TipTap 在编辑器更新时重渲染组件）
  const isActive = useCallback(
    (name: string, attrs?: Record<string, unknown>) => editor.isActive(name, attrs),
    [editor]
  );

  /**
   * 当前字号：要同时考虑三种情况，否则下拉框会一直显示「字号」——
   * 用户以为设置没生效，其实已经生效了（踩过的坑）。
   *
   *  1. 有选区 / 光标在字中间 → 读 `nodeAt(from)` 的 textStyle mark
   *  2. 光标停在文本**末尾** → `nodeAt(from)` 是下一个节点或 null，要去读
   *     `$from.marks()`（ProseMirror 会给当前位置的左邻 mark）
   *  3. 空选区且刚设过字号 → 读 `state.storedMarks`，这样"选字号 → 后续输入
   *     用它"的反馈能立刻回显
   */
  const currentSize = ((): FontSizeLevel | "" => {
    const { state } = editor;
    const pick = (marks: readonly { type: { name: string }; attrs: Record<string, unknown> }[]) => {
      for (const mark of marks) {
        if (mark.type.name === "textStyle" && typeof mark.attrs.fontSize === "string") {
          return mark.attrs.fontSize as FontSizeLevel;
        }
      }
      return null;
    };

    // 3) 空选区：优先用 storedMarks（用户刚设了"后续输入字号"）
    if (state.selection.empty && state.storedMarks) {
      const fromStored = pick(state.storedMarks);
      if (fromStored) return fromStored;
    }
    // 1)/2) 常规：$from.marks() 已涵盖"光标在字中间"和"停在末尾"两种位置
    const fromCursor = pick(state.selection.$from.marks());
    if (fromCursor) return fromCursor;
    // 兜底：选区起点节点的 mark（有选区时的常见形态）
    const { from } = state.selection;
    return pick(state.doc.nodeAt(from)?.marks ?? []) ?? "";
  })();

  return (
    <div className={`qj-menubar${compact ? " qj-menubar-compact" : ""}`}>
      {(["bold", "italic", "underline"] as const).map((name,i) => {
        const Icon = [IconBold,IconItalic,IconUnderline][i];
        const label = ["加粗","斜体","下划线"][i];
        return <button key={name} type="button" className={`qj-menubar-btn` + (isActive(name) ? " is-active" : "")}
          aria-label={label} aria-pressed={isActive(name)} title={label + " (Ctrl+" + "BIU"[i] + ")"}
          onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleMark(name).run()}>
          <Icon size={19}/>
        </button>;
      })}
      {!compact && (
        <select
          className="qj-menubar-size"
          title="字号"
          value={currentSize}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "") {
              editor.chain().focus().unsetFontSize().run();
            } else {
              editor.chain().focus().setFontSize(v as FontSizeLevel).run();
            }
          }}
        >
          <option value="">默认 {bodySize}</option>
          {FONT_SIZE_LEVELS.map((s) => (
            <option key={s} value={s}>
              {parseInt(s, 10)}
            </option>
          ))}
        </select>
      )}

      {onInsertImage && (
        <button
          type="button"
          className="qj-menubar-btn"
          title="插入图片"
          aria-label="插入图片"
          onMouseDown={e => e.preventDefault()}
          onClick={onInsertImage}
        >
          <IconImage size={19} />
        </button>
      )}
      <span className="qj-history">
        {(["undo","redo"] as const).map((name,i) => (
          <button key={name} className="qj-menubar-btn" type="button"
            title={i ? "重做 (Ctrl+Shift+Z)" : "撤销 (Ctrl+Z)"} aria-label={i ? "重做" : "撤销"}
            disabled={!editor.can()[name]()} onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus()[name]().run()}>
            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path transform={i ? "translate(24,0) scale(-1,1)" : undefined} d="M8 5 3 10l5 5M4 10h9a7 7 0 0 1 7 7v2"/>
            </svg>
          </button>
        ))}
      </span>
    </div>
  );
}
