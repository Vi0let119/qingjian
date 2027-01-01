//! 应用全局状态。
//! - DailyState：按窗口管理碎片会话和每日文件
//! - ThemeState：主题配置 + 应用/广播（M5）

use crate::storage::section_store::DailyState;
use crate::theme::ThemeState;

pub struct AppState {
    pub daily: DailyState,
    pub theme: ThemeState,
}

impl AppState {
    pub fn new() -> Result<Self, String> {
        Ok(Self {
            daily: DailyState::new(),
            theme: ThemeState::load()?,
        })
    }
}
