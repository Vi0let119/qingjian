import type { ThemeConfig } from "./api";
import { autoTextColor, contrastRatio, mixHex, parseHex } from "./contrast";

export const styles = { minimal: "极简", paper: "纸笺", focus: "沉浸", classic: "典藏", glass: "玻璃" };
export const edges = { tone: "色差", line: "细线", none: "无边界" };
export const densities = { compact: "紧凑", standard: "标准", roomy: "舒适" };
export const uiFonts = { system: "系统默认", deng: "等线", song: "宋体" };
export const bodyFonts = { sans: "黑体", song: "宋体", kai: "楷体", fang: "仿宋" };
const song = '"STZhongsong","Noto Serif SC","Songti SC","SimSun",serif';
const fonts = {
  deng: '"DengXian","Microsoft YaHei UI",sans-serif', song,
  sans: '"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif',
  kai: '"STKaiti","KaiTi",serif', fang: '"STFangsong","FangSong",serif',
};
type Style = keyof typeof styles;
type Edge = keyof typeof edges;
type Density = keyof typeof densities;
export interface Appearance {
  style?: Style | null;
  edge?: Edge | null;
  density?: Density | null;
  uiFont?: keyof typeof uiFonts | null;
  bodyFont?: keyof typeof bodyFonts | null;
  uiSize?: number | null;
  bodySize?: number | null;
  fragmentSize?: number | null;
  lineHeight?: number | null;
}

const profiles: Record<Style, [Edge, Density, number]> = {
  minimal: ["line", "standard", 5], paper: ["tone", "standard", 8],
  focus: ["none", "roomy", 7], classic: ["line", "roomy", 5], glass: ["tone", "standard", 11],
};

export function recommended(theme: ThemeConfig): Style {
  switch (theme.name) {
    case "zhubamboo": case "mizhi": case "shating": case "mingyue": return "paper";
    case "wulan": case "pulu": case "qiubo": case "malers": return "minimal";
    case "moye": case "xuanqing": case "somnus": return "focus";
    case "kucha": case "tanghong": case "taizi": case "jiuhong": return "classic";
    case "meiye": case "klein": case "zhizi": case "shiyang": case "hermes": case "hupe": return "glass";
    default: return theme.base === "dark" ? "focus" : "paper";
  }
}

function option<T extends string>(choices: Record<T, string>, key: T | null | undefined, fallback: T): T {
  return key && Object.prototype.hasOwnProperty.call(choices, key) ? key : fallback;
}

function limit(n: number | null | undefined, fallback: number, min: number, max: number) {
  return n != null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function resolveAppearance(theme: ThemeConfig) {
  const a = theme.appearance ?? {};
  const style = option(styles, a.style, recommended(theme));
  const [edge, density, radius] = profiles[style];
  const legacySize = /^\d+(\.\d+)?px$/.test(theme.tokens.font.size) ? parseFloat(theme.tokens.font.size) : 14;
  return {
    style, edge: option(edges, a.edge, edge), density: option(densities, a.density, density),
    uiFont: option(uiFonts, a.uiFont, "system"), bodyFont: option(bodyFonts, a.bodyFont, "sans"),
    uiSize: limit(a.uiSize, legacySize, 12, 20), bodySize: limit(a.bodySize, 18, 14, 24),
    fragmentSize: limit(a.fragmentSize, 16, 14, 22), lineHeight: limit(a.lineHeight, 1.8, 1.35, 2.2), radius,
  };
}

// 内置配色仅改变色板。自定义方案完整载入，包含保存时的背景、字体与风格。
export function choosePreset(prev: ThemeConfig, next: ThemeConfig, builtin: boolean): ThemeConfig {
  if (!builtin) return structuredClone(next);
  return { ...next, appearance: prev.appearance, modules: prev.modules,
    window: { ...next.window, ...prev.window } };
}

function readable(color: string, backgrounds: string[], target: string) {
  if (!parseHex(color)) return color;
  for (let step = 0; step <= 50; step++) {
    const test = mixHex(color, target, step / 50);
    if (backgrounds.every(bg => (contrastRatio(test, bg) ?? 5) >= 4.6)) return test;
  }
  return target;
}

export function appearanceVars(theme: ThemeConfig) {
  const a = resolveAppearance(theme);
  const c = theme.tokens.color;
  const dark = theme.base === "dark";
  const sheet = dark ? c.bg : c.surface;
  const side = a.edge === "none" ? sheet : dark ? c.surface : c.bg;
  const target = dark ? "#ffffff" : "#000000";
  const ink = readable(dark ? mixHex(c.text, sheet, 0.1) : c.text, [sheet, side], target);
  const hot = readable(c.primary, [sheet, side, mixHex(side, c.primary, .13)], target);
  const sub = readable(mixHex(ink, sheet, .47), [sheet, side], target);
  const ui = a.uiFont === "system" ? theme.tokens.font.family : fonts[a.uiFont];
  return {
    "--qj-font-family": ui, "--qj-font-size": a.uiSize + "px",
    "--qj-body-font": fonts[a.bodyFont], "--qj-title-font": ["classic","paper"].includes(a.style) ? song : ui,
    "--qj-body-size": a.bodySize + "px", "--qj-fragment-size": a.fragmentSize + "px",
    "--qj-leading": String(a.lineHeight), "--qj-r-sm": a.radius + "px",
    "--qj-gap": { compact: "3px", standard: "8px", roomy: "13px" }[a.density],
    "--qj-column": { compact: "765px", standard: "705px", roomy: "662px" }[a.density],
    "--qj-edge": a.edge === "line" ? "1px solid var(--qj-hairline)" : "0 solid transparent",
    "--qj-sheet": sheet, "--qj-side": side, "--qj-strip": mixHex(side, sheet, .43),
    "--qj-text": ink, "--qj-text-secondary": sub, "--qj-ink-600": sub,
    "--qj-hot": hot, "--qj-on-primary": autoTextColor(c.primary, "#ffffff", theme.base).color,
  };
}
