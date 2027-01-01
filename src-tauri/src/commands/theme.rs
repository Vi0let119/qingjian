//! 主题命令：读取/应用/预设列表/重置 + 通用设置。

use crate::state::AppState;
use crate::theme::model::ThemeConfig;
use serde::{Deserialize, Serialize};
use std::fs;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetMeta {
    pub id: String,
    pub name: String,
    /// 是否内置预设（内置不可删除）
    pub builtin: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub autosave_delay_ms: Option<u64>,
    pub default_notebook: Option<String>,
    /// 启动时显示的界面："main"（主界面）或 "fragment"（新增碎片窗口）。
    /// 缺省/None 按碎片窗口处理（见 lib.rs setup）。
    pub startup_window: Option<String>,
    /// 界面字体缩放（CSS zoom 倍率，1.0 = 标准）。缺省/None 按 1.0 处理。
    pub ui_font_scale: Option<f32>,
    pub favorite_themes: Option<Vec<String>>,
    /// 气泡视图背景波纹参数（列间距/幅度/速度/指针半径/推力 + 总开关）。
    /// 缺省/None 用前端 WAVE_DEFAULTS；老版本 settings.json 无此字段也能解析。
    pub bubble_wave: Option<BubbleWave>,
    /// 书写行间距倍率（1.0 = 标准）。作用于编辑器正文的 line-height。
    /// 缺省/None 按 1.0 处理。
    pub line_spacing: Option<f32>,
}

/// 气泡背景波纹设置。全部字段 Option：前端只传改动的部分，None 保留旧值。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BubbleWave {
    /// 总开关（关闭 = 静止成静态波纹，不跑 rAF）
    pub enabled: Option<bool>,
    /// 竖线横向间距（px）
    pub column_gap: Option<f32>,
    /// 噪声推动的水平幅度（px）
    pub amplitude: Option<f32>,
    /// 流动速度倍率（相对基准值，1.0 = 原速）
    pub speed: Option<f32>,
    /// 指针影响半径（px）
    pub pointer_radius: Option<f32>,
    /// 指针推力倍率（相对基准值，1.0 = 原强度）
    pub pointer_strength: Option<f32>,
}

impl BubbleWave {
    /// 把 Some 的字段覆盖到 target 上（None 保留 target 原值）。
    fn merge_into(&self, target: &mut BubbleWave) {
        macro_rules! merge_field {
            ($field:ident) => {
                if self.$field.is_some() {
                    target.$field = self.$field;
                }
            };
        }
        merge_field!(enabled);
        merge_field!(column_gap);
        merge_field!(amplitude);
        merge_field!(speed);
        merge_field!(pointer_radius);
        merge_field!(pointer_strength);
    }
}

/// 通用设置部分更新：仅覆盖 partial 中为 Some 的字段。
fn merge_settings(current: &mut AppSettings, partial: &AppSettings) {
    if partial.autosave_delay_ms.is_some() {
        current.autosave_delay_ms = partial.autosave_delay_ms;
    }
    if partial.default_notebook.is_some() {
        current.default_notebook = partial.default_notebook.clone();
    }
    if partial.startup_window.is_some() {
        current.startup_window = partial.startup_window.clone();
    }
    if partial.ui_font_scale.is_some() {
        current.ui_font_scale = partial.ui_font_scale;
    }
    if partial.favorite_themes.is_some() {
        current.favorite_themes.clone_from(&partial.favorite_themes);
    }
    if partial.line_spacing.is_some() {
        current.line_spacing = partial.line_spacing;
    }
    if let Some(incoming) = partial.bubble_wave.as_ref() {
        match current.bubble_wave.as_mut() {
            Some(existing) => incoming.merge_into(existing),
            None => current.bubble_wave = Some(incoming.clone()),
        }
    }
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[tauri::command]
pub fn theme_get(state: State<'_, AppState>) -> ThemeConfig {
    state.theme.get()
}

#[tauri::command]
pub fn theme_apply(
    config: ThemeConfig,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.theme.apply(&app, config)
}

/// 列出可用的预设主题（内置 + themes/ 目录下的用户主题 JSON）
#[tauri::command]
pub fn theme_list_presets() -> Result<Vec<PresetMeta>, String> {
    let themes_dir = crate::storage::paths::themes_dir().map_err(err)?;
    let mut presets = Vec::new();
    if themes_dir.exists() {
        for entry in fs::read_dir(&themes_dir).map_err(err)? {
            let entry = entry.map_err(err)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == "active.json" || !name.ends_with(".json") {
                continue;
            }
            let raw = fs::read_to_string(entry.path()).unwrap_or_default();
            if let Ok(cfg) = serde_json::from_str::<ThemeConfig>(&raw) {
                if cfg.validate().is_ok() {
                    presets.push(PresetMeta {
                        id: cfg.name.clone(),
                        name: cfg.name.clone(),
                        builtin: crate::theme::BUILTIN_PRESETS
                            .iter()
                            .any(|(n, _)| n == &cfg.name),
                    });
                }
            }
        }
    }
    Ok(presets)
}

// Windows 文件名不区分大小写。活动配置和程序预设不能被当作自定义方案覆盖。
fn reserved_theme(id: &str) -> bool {
    id.eq_ignore_ascii_case("active")
        || crate::theme::BUILTIN_PRESETS.iter().any(|(n, _)| n.eq_ignore_ascii_case(id))
        || crate::theme::LEGACY_PRESETS.iter().any(|n| n.eq_ignore_ascii_case(id))
}

/// 保存用户自定义主题方案（写为 themes/<id>.json，自动出现在预设画廊）。
/// 名称经 sanitize 转安全 id；重名（含内置名）时覆盖用户方案、拒绝内置名。
#[tauri::command]
pub fn theme_save(name: String, config: ThemeConfig) -> Result<String, String> {
    let id = crate::storage::sanitize::sanitize_name(&name);
    if reserved_theme(&id) {
        return Err(format!("「{name}」是内置主题名，请换一个名称"));
    }
    let mut cfg = config;
    cfg.name = id.clone();
    cfg.validate()?;

    let path = crate::storage::paths::themes_dir()
        .map_err(err)?
        .join(format!("{id}.json"));
    let raw = serde_json::to_string_pretty(&cfg).map_err(err)?;
    crate::storage::atomic::atomic_write(&path, &raw).map_err(|e| format!("保存主题失败: {e}"))?;
    Ok(id)
}

/// 删除用户自定义主题方案（内置不可删除）
#[tauri::command]
pub fn theme_delete(id: String) -> Result<(), String> {
    if reserved_theme(&id) {
        return Err("内置主题不可删除".into());
    }
    if !crate::storage::sanitize::is_safe_name(&id) || id.is_empty() {
        return Err(format!("非法主题 id: {id}"));
    }
    let path = crate::storage::paths::themes_dir().map_err(err)?.join(format!("{id}.json"));
    if path.exists() {
        fs::remove_file(&path).map_err(err)?;
    }
    Ok(())
}

/// 按 id 加载预设主题（内置或用户保存的方案；设置窗口预设画廊预览用）
#[tauri::command]
pub fn theme_load_preset(id: String) -> Result<ThemeConfig, String> {
    // id 校验防路径穿越（内置或用户方案都走 themes/ 目录）
    if !crate::storage::sanitize::is_safe_name(&id) || id.is_empty() {
        return Err(format!("非法主题 id: {id}"));
    }
    let path = crate::storage::paths::themes_dir().map_err(err)?.join(format!("{id}.json"));
    let raw = fs::read_to_string(&path).map_err(err)?;
    let cfg: ThemeConfig = serde_json::from_str(&raw).map_err(err)?;
    cfg.validate()?;
    Ok(cfg)
}

/// 恢复内置默认主题
#[tauri::command]
pub fn theme_reset(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let cfg: ThemeConfig = serde_json::from_str(crate::theme::BUILTIN_PRESET_RAW)
        .map_err(|e| format!("内置预设损坏: {e}"))?;
    state.theme.apply(&app, cfg)
}

/// 主题背景图导入：把用户选择的图片复制进数据目录（themes/bg/），
/// 使其落在 assetProtocol scope（$APPDATA/轻笺/**）内，前端可用 convertFileSrc 引用。
#[tauri::command]
pub fn theme_import_background(file_path: String) -> Result<String, String> {
    let src = std::path::PathBuf::from(&file_path);
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "无法识别文件扩展名".to_string())?;
    if !["png", "jpg", "jpeg", "webp"].contains(&ext.as_str()) {
        return Err(format!("不支持的图片格式: {ext}"));
    }
    let bytes = fs::read(&src).map_err(|e| format!("读取所选图片失败: {e}"))?;

    let bg_dir = crate::storage::paths::themes_dir().map_err(err)?.join("bg");
    fs::create_dir_all(&bg_dir).map_err(err)?;
    let name = format!("{}.{}", uuid::Uuid::new_v4().simple(), ext);
    let dest = bg_dir.join(&name);
    crate::storage::atomic::atomic_write_bytes(&dest, &bytes).map_err(|e| format!("保存背景图失败: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn settings_get() -> Result<AppSettings, String> {
    let path = crate::storage::paths::settings_dir()?.join("settings.json");
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| format!("设置文件格式错误，已保留原文件: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(e) => Err(err(e)),
    }
}

// 合并、写文件与通知按同一顺序执行。原子替换本身无法防止两次读取同一旧值。
fn update_settings(partial: AppSettings, notify: impl FnOnce(&AppSettings)) -> Result<(), String> {
    static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITER.lock().map_err(err)?;
    let path = crate::storage::paths::settings_dir()?.join("settings.json");
    let mut current = settings_get()?;
    merge_settings(&mut current, &partial);
    let raw = serde_json::to_string_pretty(&current).map_err(err)?;
    crate::storage::atomic::atomic_write(&path, &raw).map_err(err)?;
    notify(&current);
    Ok(())
}

#[tauri::command]
pub fn settings_set(partial: AppSettings, app: AppHandle) -> Result<(), String> {
    update_settings(partial, |current| {
        if let Err(e) = app.emit("settings://changed", current) {
            eprintln!("[qj] 设置已保存，通知窗口失败: {e}");
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_names_protect_active_and_builtins() {
        for id in ["ACTIVE", "active", "ZhuBamboo", "moye"] {
            assert!(reserved_theme(id));
        }
        assert!(!reserved_theme("自定义"));
    }

    #[test]
    fn concurrent_patches_preserve_fields_and_corrupt_settings_are_not_overwritten() {
        use crate::storage::paths;
        let _guard = paths::TEST_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::env::set_var("QINGJIAN_DATA_DIR", &dir);
        paths::ensure_dirs().unwrap();
        std::thread::scope(|scope| {
            for patch in [
                AppSettings { ui_font_scale: Some(1.2), ..Default::default() },
                AppSettings { favorite_themes: Some(vec!["moye".into()]), ..Default::default() },
                AppSettings { line_spacing: Some(1.4), ..Default::default() },
                AppSettings { startup_window: Some("main".into()), ..Default::default() },
            ] {
                scope.spawn(move || update_settings(patch, |_| {}).unwrap());
            }
        });
        let result = settings_get().unwrap();
        assert_eq!(result.ui_font_scale, Some(1.2));
        assert_eq!(result.favorite_themes, Some(vec!["moye".to_owned()]));
        assert_eq!(result.line_spacing, Some(1.4));
        assert_eq!(result.startup_window.as_deref(), Some("main"));
        let path = paths::settings_dir().unwrap().join("settings.json");
        fs::write(&path, "{").unwrap();
        assert!(update_settings(AppSettings::default(), |_| panic!("不应广播")).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "{");
        std::env::remove_var("QINGJIAN_DATA_DIR");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn app_settings_camel_case_roundtrip() {
        let raw = r#"{"autosaveDelayMs":400,"defaultNotebook":"inbox","startupWindow":"main","uiFontScale":1.25}"#;
        let parsed: AppSettings = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.startup_window.as_deref(), Some("main"));
        assert_eq!(parsed.ui_font_scale, Some(1.25));

        // 缺省字段 → None（老版本 settings.json 无新字段也兼容）
        let legacy: AppSettings = serde_json::from_str("{}").unwrap();
        assert!(legacy.startup_window.is_none());
        assert!(legacy.ui_font_scale.is_none());
    }

    #[test]
    fn merge_settings_only_overwrites_some_fields() {
        let mut current = AppSettings {
            autosave_delay_ms: Some(400),
            default_notebook: Some("inbox".into()),
            startup_window: Some("main".into()),
            ui_font_scale: Some(1.0),
            favorite_themes: None,
            bubble_wave: None,
            line_spacing: None,
        };
        merge_settings(
            &mut current,
            &AppSettings {
                startup_window: Some("fragment".into()),
                ui_font_scale: Some(1.3),
                ..Default::default()
            },
        );
        assert_eq!(current.startup_window.as_deref(), Some("fragment"));
        assert_eq!(current.ui_font_scale, Some(1.3));
        assert_eq!(current.autosave_delay_ms, Some(400));
        assert_eq!(current.default_notebook.as_deref(), Some("inbox"));
    }

    #[test]
    fn bubble_wave_camel_case_roundtrip() {
        let raw = r#"{"bubbleWave":{"enabled":false,"columnGap":16,"amplitude":40,
                        "speed":1.5,"pointerRadius":220,"pointerStrength":0.8}}"#;
        let parsed: AppSettings = serde_json::from_str(raw).unwrap();
        let wave = parsed.bubble_wave.expect("bubbleWave 应被解析");
        assert_eq!(wave.enabled, Some(false));
        assert_eq!(wave.column_gap, Some(16.0));
        assert_eq!(wave.amplitude, Some(40.0));
        assert_eq!(wave.speed, Some(1.5));
        assert_eq!(wave.pointer_radius, Some(220.0));
        assert_eq!(wave.pointer_strength, Some(0.8));

        // 老版本 settings.json（完全没有 bubbleWave）也能解析
        let legacy: AppSettings = serde_json::from_str(r#"{"uiFontScale":1.2}"#).unwrap();
        assert!(legacy.bubble_wave.is_none());
    }

    #[test]
    fn bubble_wave_partial_patch_keeps_other_fields() {
        let mut current = AppSettings {
            bubble_wave: Some(BubbleWave {
                enabled: Some(true),
                column_gap: Some(10.0),
                ..Default::default()
            }),
            ..Default::default()
        };
        // 只改间距，其余字段应原样保留（滑杆各自独立落盘的场景）
        merge_settings(
            &mut current,
            &AppSettings {
                bubble_wave: Some(BubbleWave {
                    column_gap: Some(24.0),
                    ..Default::default()
                }),
                ..Default::default()
            },
        );
        let wave = current.bubble_wave.expect("bubble_wave 应存在");
        assert_eq!(wave.column_gap, Some(24.0));
        assert_eq!(wave.enabled, Some(true));
    }

    #[test]
    fn line_spacing_roundtrip_and_merge() {
        // camelCase 解析
        let parsed: AppSettings = serde_json::from_str(r#"{"lineSpacing":1.35}"#).unwrap();
        assert_eq!(parsed.line_spacing, Some(1.35));

        // 老配置没有该字段 → None（前端回落到 1.0）
        let legacy: AppSettings = serde_json::from_str(r#"{"uiFontScale":1.2}"#).unwrap();
        assert!(legacy.line_spacing.is_none());

        // 局部覆盖：只改行间距，字体缩放保留
        let mut current = AppSettings {
            ui_font_scale: Some(1.2),
            line_spacing: Some(1.0),
            ..Default::default()
        };
        merge_settings(
            &mut current,
            &AppSettings {
                line_spacing: Some(1.4),
                ..Default::default()
            },
        );
        assert_eq!(current.line_spacing, Some(1.4));
        assert_eq!(current.ui_font_scale, Some(1.2));
    }

    #[test]
    fn bubble_wave_merge_creates_when_absent() {
        let mut current = AppSettings::default();
        merge_settings(
            &mut current,
            &AppSettings {
                bubble_wave: Some(BubbleWave {
                    enabled: Some(false),
                    ..Default::default()
                }),
                ..Default::default()
            },
        );
        assert_eq!(current.bubble_wave.unwrap().enabled, Some(false));
    }
}
