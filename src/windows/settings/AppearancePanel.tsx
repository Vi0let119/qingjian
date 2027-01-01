import { useState } from "react";
import type { Appearance } from "../../lib/appearance";
import { resolveAppearance, styles, edges, densities, uiFonts, bodyFonts, recommended } from "../../lib/appearance";
import type { ThemeConfig } from "../../lib/api";
import { IconTrash } from "../../components/common/icons";

export interface Preset { id: string; cfg: ThemeConfig; builtin: boolean }
interface GalleryProps {
  presets: Preset[];
  labels: Record<string,string>;
  current: string;
  favorites: string[];
  onFavorite: (id: string) => void;
  onChoose: (p: Preset) => void;
  onDelete: (id: string) => void;
}

function Options<K extends string>({ label, choices, value, onSelect }: {
  label: string; choices: Record<K, string>; value: K; onSelect: (k: K) => void;
}) {
  return <div className="qj-options" role="group" aria-label={label}>
    {(Object.keys(choices) as K[]).map(k => <button type="button" key={k}
      aria-pressed={value === k} data-choice={k} onClick={() => onSelect(k)}>{choices[k]}</button>)}
  </div>;
}

const filters = { all: "全部", light: "浅色", dark: "深色", favorites: "收藏", custom: "自定义" };

export function PaletteGallery({ presets, labels, current, favorites, onFavorite, onChoose, onDelete }: GalleryProps) {
  const [filter, setFilter] = useState<keyof typeof filters>("all");
  const filtered = presets.filter(p => filter === "all" || filter === p.cfg.base ||
    (filter === "favorites" && favorites.includes(p.id)) || (filter === "custom" && !p.builtin));
  return <>
    <Options label="配色筛选" choices={filters} value={filter} onSelect={setFilter} />
    <div className="qj-preset-grid">
      {filtered.map(p => {
        const { id, cfg, builtin } = p;
        const { primary, bg, surface, text } = cfg.tokens.color;
        const name = labels[id] ?? id;
        const favorite = favorites.includes(id);
        return <div key={id} className={"qj-preset-card" + (current === id ? " is-active" : "")}>
          <button className="qj-pick-color" type="button" data-preset={id} aria-pressed={current === id}
            title={name + " · " + styles[resolveAppearance(cfg).style]} onClick={() => onChoose(p)}>
            <span className="qj-mini" style={{ background: surface, color: text }} aria-hidden="true">
              <span style={{background: bg}}><i style={{background:primary}}/><i/><i/></span>
              <span><i/><i/><i/><i/></span>
            </span>
            <span className="qj-preset-name">{name}</span>
          </button>
          <button type="button" className="qj-fav" aria-pressed={favorite} title={(favorite ? "取消收藏" : "收藏") + name}
            onClick={() => onFavorite(id)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
              <path d="m12 2 3.1 6.6 7.3 1-5.3 5.1 1.3 7.2-6.4-3.5-6.4 3.5 1.3-7.2-5.3-5.1 7.3-1Z"/>
            </svg>
          </button>
          {!builtin && <button type="button" className="qj-remove-color" title={"删除" + name}
            onClick={() => onDelete(id)}><IconTrash size={15}/></button>}
        </div>;
      })}
    </div>
    {!filtered.length && <p className="qj-settings-note">{filter === "favorites"
      ? "点配色旁的星标，即可在这里找到它。" : "暂无方案。可以将当前外观另存为自定义方案。"}</p>}
  </>;
}

const ranges = [
  ["uiSize","界面字号",13,18,1], ["bodySize","正文字号",14,24,1],
  ["fragmentSize","碎片字号",14,22,1], ["lineHeight","行距",1.35,2.2,.05],
] as const;

export function AppearancePanel({ cfg, update, scale, lineScale }: {
  cfg: ThemeConfig; update: (patch: Appearance) => void; scale: number; lineScale: number;
}) {
  const a = resolveAppearance(cfg);
  const auto = !cfg.appearance?.style;
  const [fragment, setFragment] = useState(false);
  const options = <K extends "style" | "edge" | "density" | "uiFont" | "bodyFont">(
    k: K, label: string, choices: Record<typeof a[K],string>) => (
    <div className="qj-appearance-option">
      <span>{label}</span>
      <Options label={label} choices={choices} value={a[k]} onSelect={v => update(k === "style"
        ? { style: v as Appearance["style"], edge: null, density: null }
        : { [k]: v })} />
    </div>
  );
  return <section className="qj-appearance">
    <div className="qj-design-sample">
      <div className="qj-sample-nav">
        <strong>轻笺</strong><span>山野手记</span><em>山中小住</em>
      </div>
      <div className="qj-sample-page">
        <button type="button" onClick={() => setFragment(!fragment)}>{fragment ? "看正文" : "看碎片"}</button>
        <strong>{fragment ? "碎片" : "山中小住"}</strong>
        <p className={fragment ? "is-fragment" : ""}>{fragment ? "等到冬天，再翻到这一页。" : "山谷里浮着一层很薄的雾。推开木窗，先听见了橹声。"}</p>
      </div>
    </div>
    <div className="qj-appearance-head">
      <h3>风格与排版</h3>
      <label><input type="checkbox" checked={auto} onChange={() => update(auto
        ? { style: a.style } : { style: null, edge: null, density: null })}/>跟随配色推荐</label>
    </div>
    {options("style","界面风格", styles)}
    {options("edge","分隔方式", edges)}
    {options("density","界面密度", densities)}
    {options("uiFont","界面字体", uiFonts)}
    {options("bodyFont","正文字体", bodyFonts)}
    <div className="qj-type-ranges">
      {ranges.map(([k,label,min,max,step]) => <label key={k}><span>{label}</span>
        <input aria-label={label} data-type={k} type="range" min={min} max={max} step={step}
          value={a[k]} onChange={e => {
            if (k === "fragmentSize" || k === "bodySize") setFragment(k === "fragmentSize");
            update({ [k]: +e.target.value });
          }} />
        <output>{Number(a[k].toFixed(2))}{k === "lineHeight" ? " 倍" : " px"}</output>
      </label>)}
    </div>
    <div className="qj-appearance-head">
      <span className="qj-settings-note">推荐风格 · {styles[recommended(cfg)]}</span>
      <button className="qj-btn" onClick={() => update({style:null, edge:null, density:null, uiFont:null,
        bodyFont:null, uiSize:14, bodySize:18, fragmentSize:16, lineHeight:1.8})}>恢复推荐</button>
    </div>
    {(scale !== 1 || lineScale !== 1) && <p className="qj-settings-note">已叠加通用设置中的界面缩放 {Math.round(scale*100)}% 和行距倍率 {Math.round(lineScale*100)}%。</p>}
  </section>;
}
