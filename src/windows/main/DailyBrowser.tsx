// 每日碎片历史浏览：左侧日期列表 + 右侧只读渲染当日整合文件。
// 坑：TipTapEditor 的 initialContent 只在创建时生效——若在内容异步到达前挂载，
// 后续内容更新会被忽略（永远空白）。用 loaded 门控：内容到达后才挂载编辑器。
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../../lib/api";
import { fmtDay } from "../../lib/dates";
import { TipTapEditor } from "../../components/editor/TipTapEditor";
import { useFragmentStore } from "../../stores/useFragmentStore";
import { absToDataUri } from "../../lib/dataUri";
import { relToAbs } from "../../lib/paths";
import { confirmAction } from "../../lib/confirm";
import { useWheelScroll } from "../../lib/useWheelScroll";

interface LoadedDay {
  revision: number;
  day: string;
  content: string;
  absPath: string;
}

export function DailyBrowser() {
  const closeDailyBrowser = useFragmentStore((s) => s.closeDailyBrowser);
  const [days, setDays] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<LoadedDay | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // WebView2 滚轮接管
  const daysRef = useRef<HTMLElement>(null);
  useWheelScroll(daysRef);

  // 先监听再读取。普通更新只通知涉及的日期，删除或异常时才重新枚举目录。
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    let listing = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!disposed) setReloadTick((t) => t + 1);
      }, 60);
    };

    async function refreshList() {
      if (listing) {
        again = true;
        return;
      }
      listing = true;
      try {
        do {
          again = false;
          const list = await api.dailyListDays();
          if (disposed) return;
          if (again) continue;
          setDays(list);
          setSelected((cur) => cur && list.includes(cur) ? cur : list[0] ?? null);
          if (selectedRef.current && list.includes(selectedRef.current)) reload();
        } while (again);
      } catch (error) {
        if (!disposed) useFragmentStore.setState({ error: "读取碎片列表失败。" + String(error) });
      } finally {
        listing = false;
      }
    }

    void listen<string[] | null>("daily://changed", ({ payload }) => {
      if (disposed) return;
      if (!payload || listing) {
        void refreshList();
        return;
      }
      setDays((prev) => Array.from(new Set([...payload, ...prev])).sort().reverse());
      setSelected((cur) => cur ?? payload[0] ?? null);
      if (selectedRef.current && payload.includes(selectedRef.current)) reload();
    }, { target: "main" }).then((unlisten) => {
      if (disposed) unlisten();
      else off = unlisten;
    }).catch((e) => {
      if (!disposed) useFragmentStore.setState({ error: "订阅碎片更新失败。" + String(e) });
    }).finally(() => {
      if (!disposed) void refreshList();
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      off?.();
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setLoaded((last) => last?.day === selected ? last : null);
    setLoadError(null);
    api
      .dailyRead(selected)
      .then((r) => {
        if (!alive) return;
        setLoaded((last) => last?.day === selected && last.content === r.content
          ? last : { ...r, day: selected, revision: reloadTick });
      })
      .catch((e) => {
        if (alive) setLoadError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [selected, reloadTick]);

  return (
    <div className="qj-daily">
      <header className="qj-daily-header">
        <button type="button" className="qj-daily-back" onClick={closeDailyBrowser}>
          ← 返回笔记
        </button>
        <span className="qj-daily-title">每日碎片</span>
        <button type="button" className="qj-tab-close" title="关闭" onClick={closeDailyBrowser}>
          ×
        </button>
      </header>
      <div className="qj-daily-body">
        <nav className="qj-daily-days" ref={daysRef}>
          {days.length === 0 && <div className="qj-empty qj-empty-small">还没有碎片记录</div>}
          {days.map((day) => (
            <div
              key={day}
              className={`qj-daily-day${selected === day ? " is-active" : ""}`}
              onClick={() => setSelected(day)}
            >
              <span className="qj-daily-day-main">
                {fmtDay(day)}
                <span className="qj-daily-day-date">{day}</span>
              </span>
              <button
                type="button"
                className="qj-daily-day-del"
                title="删除这一天的全部碎片"
                onClick={(e) => {
                  e.stopPropagation();
                  confirmAction(`删除 ${day} 的全部碎片记录？此操作不可恢复。`, () => {
                    void api.dailyDeleteDay(day).catch((e) =>
                      useFragmentStore.setState({ error: String(e) })
                    );
                  });
                }}
              >
                🗑
              </button>
            </div>
          ))}
        </nav>
        <div className="qj-daily-content">
          {!selected ? (
            <div className="qj-empty">
              <p className="qj-empty-hint">选择左侧日期查看当日碎片</p>
            </div>
          ) : loadError ? (
            <div className="qj-empty">读取失败：{loadError}</div>
          ) : loaded?.day !== selected ? (
            <div className="qj-empty">加载中…</div>
          ) : (
            <TipTapEditor
              // 内容确实变化后才替换只读编辑器，后台读取期间保留上一版。
              key={loaded.day + "-" + loaded.revision}
              initialContent={loaded.content}
              readonly
              onSave={async () => {}}
              resolveImageSrc={async (rel) => absToDataUri(relToAbs(loaded.absPath, rel))}
            />
          )}
        </div>
      </div>
    </div>
  );
}
