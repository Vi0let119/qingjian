import { describe, expect, it } from "vitest";
import type { ThemeConfig } from "./api";
import { appearanceVars, choosePreset, resolveAppearance, styles } from "./appearance";
import { contrastRatio } from "./contrast";

const palettes = Object.values(import.meta.glob<ThemeConfig>("../../src-tauri/themes/*.json",
  { eager: true, import: "default" }));
const get = (name: string) => structuredClone(palettes.find(t => t.name === name)!);

describe("外观系统", () => {
  it("21 套旧配色各自匹配风格，默认正文 18px、碎片 16px", () => {
    expect(palettes).toHaveLength(21);
    expect(resolveAppearance(get("zhubamboo"))).toMatchObject({ style:"paper", edge:"tone", bodySize:18, fragmentSize:16 });
    expect(resolveAppearance(get("jiuhong")).style).toBe("classic");
    expect(resolveAppearance(get("moye")).style).toBe("focus");
    expect(resolveAppearance(get("klein")).style).toBe("glass");
  });
  it("105 种搭配的正文、辅助文字、强调色和按钮文字保持对比度", () => {
    for (const cfg of palettes) {
      for (const style of Object.keys(styles) as (keyof typeof styles)[]) {
        const vars = appearanceVars({ ...cfg, appearance: {style} });
        for (const bg of [vars["--qj-side"],vars["--qj-sheet"]]) {
          for (const text of [vars["--qj-text"],vars["--qj-text-secondary"],vars["--qj-hot"]]) {
            expect(contrastRatio(text,bg),cfg.name + style + text).toBeGreaterThanOrEqual(4.5);
          }
        }
        expect(contrastRatio(cfg.tokens.color.primary,vars["--qj-on-primary"])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("选择内置配色保留手动调节，用户方案完整还原", () => {
    const a = get("zhubamboo"), b = get("klein");
    a.appearance = {style:"minimal",edge:"none",density:"compact",bodyFont:"song",uiSize:16,fragmentSize:19};
    a.window.backgroundImage = "wallpaper";
    a.modules.editor.solidColor = "#888888";
    const next = choosePreset(a,b,true);
    expect(next.window.backgroundImage).toBe("wallpaper");
    expect(next.modules.editor.solidColor).toBe("#888888");
    expect(next.tokens).toEqual(b.tokens);
    expect(resolveAppearance(next)).toMatchObject(a.appearance);
    expect(choosePreset(next,b,false)).toEqual(b);
  });
  it("恢复自动推荐时跟随配色，超界字号回到安全范围", () => {
    const a = get("mizhi");
    a.appearance = { style:null, edge:null, bodySize:99, fragmentSize:0, lineHeight:NaN };
    expect(resolveAppearance(choosePreset(a,get("moye"),true))).toMatchObject({
      style:"focus",edge:"none",bodySize:24,fragmentSize:14,lineHeight:1.8,
    });
  });
});
