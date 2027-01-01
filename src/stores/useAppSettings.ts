import { create } from "zustand";
import { api, type AppSettings } from "../lib/api";
import { createAutosave, type Flush } from "../lib/autosave";
import { normalizeWaveSettings, type WaveSettings } from "../lib/waveSettings";

interface SettingsState {
  settings: AppSettings | null;
  wave: WaveSettings;
  error: string | null;
  receive: (snapshot: AppSettings) => void;
  change: (patch: AppSettings) => void;
  flush: Flush;
}

function merge(base: AppSettings, patch: AppSettings): AppSettings {
  const next = { ...base, ...patch };
  if (patch.bubbleWave) next.bubbleWave = { ...base.bubbleWave, ...patch.bubbleWave };
  return next;
}

// 每个 WebView 有一个状态实例。滑杆共用一次写盘和广播，保留写入途中产生的新修改。
export const useAppSettings = create<SettingsState>((set, get) => {
  let pending: AppSettings = {};
  let sending: AppSettings = {};
  const update = (settings: AppSettings) => set({
    settings, wave: normalizeWaveSettings(settings.bubbleWave),
  });
  const autosave = createAutosave(350, async () => {
    sending = pending;
    pending = {};
    try {
      await api.settingsSet(sending);
    } catch (error) {
      pending = merge(sending, pending);
      throw error;
    } finally {
      sending = {};
    }
  }, (status, error) => {
    if (status === "error") set({ error: "通用设置保存失败，请按 Ctrl+S 重试。" + String(error) });
    if (status === "saved") set({ error: null });
  });

  return {
    settings: null,
    wave: normalizeWaveSettings(null),
    error: null,
    receive: (snapshot) => update(merge(merge(snapshot, sending), pending)),
    change: (patch) => {
      pending = merge(pending, patch);
      update(merge(get().settings ?? {}, patch));
      autosave.changed();
    },
    flush: autosave.flush,
  };
});
