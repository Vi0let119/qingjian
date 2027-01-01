//! 每日碎片 section 拼接引擎（核心难点）。
//!
//! 方案：标记块拼接（marker-splice），不是整文件重建——进程重启后内存 store 为空，
//! 若每次保存重建整文件，第一个新窗口的首次保存会抹掉当日此前所有碎片。
//! 拼接式每次只读改写属于自己的块，块外内容（含外部编辑）永远保留。
//!
//! 文件格式（daily/2026-08-15.md）：
//! ```markdown
//! # 2026-08-15
//!
//! <!-- qj:section:<uuid> begin -->
//! ## 碎片 · 14:23
//! 内容……
//! <!-- qj:section:<uuid> end -->
//! ```
//!
//! 并发安全：DailyState 单锁串行化所有 mutation 与读-改-写；
//! 落盘用 atomic.rs 的临时文件 + rename（Windows 原子覆盖）。

use crate::storage::atomic;
use chrono::{DateTime, Local, NaiveDate};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

#[derive(Clone, Debug)]
pub struct Section {
    pub id: String,
    pub day: NaiveDate,
    pub created_at: DateTime<Local>,
    pub content: String,
    // 新文件已落盘但旧文件尚未清理时，必须记住旧日期，重试不能丢掉新块。
    pending_cleanup: Option<NaiveDate>,
}

/// 会话跟随窗口，日期只属于各自的块。注册、写盘、删除和注销共用一把锁。
#[derive(Default)]
pub struct DailyState {
    sessions: Mutex<HashMap<String, Section>>,
}

impl DailyState {
    pub fn new() -> Self {
        Self::default()
    }
}

// ---------- 块渲染与拼接 ----------

pub fn begin_marker(id: &str) -> String {
    format!("<!-- qj:section:{id} begin -->")
}

pub fn end_marker(id: &str) -> String {
    format!("<!-- qj:section:{id} end -->")
}

fn render_block(section: &Section) -> String {
    let time = section.created_at.format("%H:%M");
    format!(
        "{}\n## 碎片 · {}\n{}\n{}",
        begin_marker(&section.id),
        time,
        section.content.trim(),
        end_marker(&section.id)
    )
}

/// 当日文件头（文件不存在时初始化用）
fn file_header(day: NaiveDate) -> String {
    format!("# {}\n", day.format("%Y-%m-%d"))
}

/// 把某个 section 的块写进当日文件：
/// - 文件不存在：创建（含头）并追加块
/// - 标记存在：替换标记内部
/// - 标记被外部删除：追加到末尾（保留外部内容）
pub fn splice_section(path: &Path, section: &Section) -> std::io::Result<()> {
    let begin = begin_marker(&section.id);
    let end = end_marker(&section.id);
    let block = render_block(section);

    let existing = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => file_header(section.day),
        Err(e) => return Err(e),
    };

    let (start, end_idx) = find_markers(&existing, &begin, &end);
    let new_content = match (start, end_idx) {
        (Some(s), Some(e)) => {
            let mut out = String::with_capacity(existing.len() + block.len());
            out.push_str(&existing[..s]);
            out.push_str(&block);
            out.push_str(&existing[e..]);
            out
        }
        _ => {
            let mut out = existing;
            if !out.ends_with('\n') {
                out.push('\n');
            }
            out.push('\n');
            out.push_str(&block);
            out.push('\n');
            out
        }
    };

    atomic::atomic_write(path, &new_content)
}

/// 从文件中移除某 section 的块（含标记行）
pub fn remove_section_from_file(path: &Path, section_id: &str) -> std::io::Result<()> {
    let existing = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let begin = begin_marker(section_id);
    let end = end_marker(section_id);
    let (start, end_idx) = find_markers(&existing, &begin, &end);
    if let (Some(s), Some(e)) = (start, end_idx) {
        let mut out = String::with_capacity(existing.len());
        out.push_str(&existing[..s]);
        out.push_str(&existing[e..]);
        atomic::atomic_write(path, &out)
    } else {
        Ok(())
    }
}

/// 查找 begin/end 标记的行首位置与 end 标记行末位置
fn find_markers(content: &str, begin: &str, end: &str) -> (Option<usize>, Option<usize>) {
    let start = content.find(begin);
    let end_idx = start.and_then(|i| content[i..].find(end).map(|j| i + j + end.len()));
    (start, end_idx)
}

/// 仅清理成对、含自动标题且正文为空的旧块。原样保留块外的 Markdown。
fn remove_empty_sections(path: &Path) -> std::io::Result<usize> {
    let mut content = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    let mut ranges = Vec::new();
    let mut offset = 0;
    let mut open = None;
    for line in content.split_inclusive('\n') {
        let start = offset;
        offset += line.len();
        let Some(marker) = line.trim().strip_prefix("<!-- qj:section:") else { continue };
        if let Some(id) = marker.strip_suffix(" begin -->") {
            open = Some((id, start, offset));
        } else if let Some(id) = marker.strip_suffix(" end -->") {
            if let Some((expected, begin, body)) = open.take() {
                let mut lines = content[body..start].lines();
                if id == expected
                    && lines.next().is_some_and(|l| l.starts_with("## 碎片 · "))
                    && lines.all(|l| l.trim().is_empty())
                {
                    ranges.push(begin..offset);
                }
            }
        }
    }
    let removed = ranges.len();
    if removed > 0 {
        for range in ranges.into_iter().rev() {
            content.replace_range(range, "");
        }
        atomic::atomic_write(path, &content)?;
    }
    Ok(removed)
}

// ---------- DailyState 操作（全部在单锁内） ----------

fn today() -> NaiveDate {
    Local::now().date_naive()
}

fn day_path(day: NaiveDate) -> Result<std::path::PathBuf, String> {
    Ok(crate::storage::paths::daily_dir()
        .map_err(|e| e.to_string())?
        .join(format!("{}.md", day.format("%Y-%m-%d"))))
}

impl DailyState {
    pub fn register(&self, label: &str) -> Result<Section, String> {
        self.register_on(label, today())
    }

    fn register_on(&self, label: &str, day: NaiveDate) -> Result<Section, String> {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(existing) = sessions.get(label) {
            return Ok(existing.clone());
        }
        if !sessions.values().any(|s| s.day == day) {
            remove_empty_sections(&day_path(day)?).map_err(|e| format!("读取当日碎片失败: {e}"))?;
        }
        let section = Section {
            id: uuid::Uuid::new_v4().simple().to_string(),
            day,
            created_at: Local::now(),
            content: String::new(),
            pending_cleanup: None,
        };
        sessions.insert(label.to_owned(), section.clone());
        Ok(section)
    }

    pub fn save(&self, label: &str, id: &str, content: String) -> Result<Vec<NaiveDate>, String> {
        self.save_on(label, id, content, today())
    }

    fn save_on(&self, label: &str, id: &str, content: String, day: NaiveDate) -> Result<Vec<NaiveDate>, String> {
        let mut sessions = self.sessions.lock().unwrap();
        let current = sessions.get_mut(label).filter(|s| s.id == id).ok_or("碎片会话已失效")?;
        let mut changed = Vec::new();
        let cleanup = |s: &mut Section, changed: &mut Vec<NaiveDate>| -> Result<(), String> {
            if let Some(old) = s.pending_cleanup {
                remove_section_from_file(&day_path(old)?, &s.id)
                    .map_err(|e| format!("新记录已保存，清理旧日期失败，请重试: {e}"))?;
                s.pending_cleanup = None;
                changed.push(old);
            }
            Ok(())
        };
        cleanup(current, &mut changed)?;
        let was_saved = !current.content.trim().is_empty();
        if content.trim().is_empty() {
            if was_saved {
                remove_section_from_file(&day_path(current.day)?, id)
                    .map_err(|e| format!("清空碎片失败: {e}"))?;
                changed.push(current.day);
            }
            current.content = content;
            current.day = day;
        } else {
            let next = Section {
                id: id.to_owned(), day, created_at: current.created_at, content,
                pending_cleanup: (was_saved && current.day != day).then_some(current.day),
            };
            splice_section(&day_path(day)?, &next).map_err(|e| format!("保存碎片失败: {e}"))?;
            changed.push(day);
            *current = next;
            cleanup(current, &mut changed)?;
        }
        Ok(changed)
    }

    pub fn unregister_by_label(&self, label: &str) {
        self.sessions.lock().unwrap().remove(label);
    }

    pub fn delete_day(&self, day: NaiveDate) -> Result<Option<String>, String> {
        let sessions = self.sessions.lock().unwrap();
        if sessions.values().any(|s| s.day == day || s.pending_cleanup == Some(day)) {
            return Err("这一天仍有打开的碎片，请先关闭对应窗口再删除。".into());
        }
        let path = day_path(day)?;
        let content = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("读取碎片失败: {e}")),
        };
        fs::remove_file(path).map_err(|e| format!("删除碎片失败: {e}"))?;
        Ok(Some(content))
    }
}

// ---------- 测试 ----------

#[cfg(test)]
mod tests {
    use super::*;

    fn with_test_env(f: impl FnOnce() + Send + 'static) {
        let _g = crate::storage::paths::TEST_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join("qingjian-test-sections");
        let _ = fs::remove_dir_all(&dir);
        std::env::set_var("QINGJIAN_DATA_DIR", &dir);
        crate::storage::paths::ensure_dirs().unwrap();
        f();
        let _ = fs::remove_dir_all(&dir);
        std::env::remove_var("QINGJIAN_DATA_DIR");
    }

    fn test_section(id: &str, day: NaiveDate, content: &str) -> Section {
        Section {
            id: id.to_string(),
            day,
            created_at: Local::now(),
            content: content.to_string(),
            pending_cleanup: None,
        }
    }

    #[test]
    fn midnight_preserves_old_windows_and_failed_move_is_retryable() {
        with_test_env(|| {
            let state = DailyState::new();
            let old = today().pred_opt().unwrap();
            let a = state.register_on("a", old).unwrap();
            state.save_on("a", &a.id, "旧记录".into(), old).unwrap();
            let b = state.register("b").unwrap();
            assert_eq!(state.register("a").unwrap().id, a.id);
            let path = day_path(today()).unwrap();
            fs::write(&path, [0xff]).unwrap();
            assert!(state.save("a", &a.id, "新记录".into()).is_err());
            assert_eq!(fs::read(&path).unwrap(), [0xff]);
            assert!(fs::read_to_string(day_path(old).unwrap()).unwrap().contains("旧记录"));
            fs::remove_file(&path).unwrap();
            state.save("b", &b.id, "另一窗口".into()).unwrap();
            state.save("a", &a.id, "新记录".into()).unwrap();
            let saved = fs::read_to_string(path).unwrap();
            assert!(saved.contains("新记录") && saved.contains("另一窗口"));
            assert!(!fs::read_to_string(day_path(old).unwrap()).unwrap().contains(&a.id));
        });
    }

    #[test]
    fn sessions_are_bound_to_windows_and_reload_restores_content() {
        with_test_env(|| {
            let state = DailyState::new();
            let a = state.register("a").unwrap();
            state.register("b").unwrap();
            assert!(state.save("b", &a.id, "错窗".into()).is_err());
            assert_eq!(state.save("a", &a.id, "已保存".into()).unwrap(), vec![today()]);
            assert_eq!(state.register("a").unwrap().content, "已保存");
            state.unregister_by_label("a");
            state.register("a").unwrap();
            assert!(state.save("a", &a.id, "旧窗口".into()).is_err());
        });
    }

    #[test]
    fn midnight_cleanup_failure_then_clear_removes_both_copies() {
        with_test_env(|| {
            let state = DailyState::new();
            let old = today().pred_opt().unwrap();
            let a = state.register_on("a", old).unwrap();
            state.save_on("a", &a.id, "昨天".into(), old).unwrap();
            let path = day_path(old).unwrap();
            let backup = fs::read(&path).unwrap();
            fs::write(&path, [0xff]).unwrap();
            assert!(state.save("a", &a.id, "今天".into()).is_err());
            assert!(state.delete_day(old).is_err());
            assert!(state.delete_day(today()).is_err());
            assert_eq!(state.register("a").unwrap().content, "今天");
            fs::write(&path, backup).unwrap();
            let days = state.save("a", &a.id, "".into()).unwrap();
            assert_eq!(days, vec![old, today()]);
            for day in days {
                assert!(!fs::read_to_string(day_path(day).unwrap()).unwrap().contains(&a.id));
            }
        });
    }

    #[test]
    fn deletion_and_registration_share_session_state() {
        with_test_env(|| {
            let state = DailyState::new();
            let a = state.register("a").unwrap();
            state.save("a", &a.id, "未关窗".into()).unwrap();
            assert!(state.delete_day(today()).is_err());
            state.unregister_by_label("a");
            assert!(state.delete_day(today()).unwrap().unwrap().contains("未关窗"));
            assert_ne!(state.register("a").unwrap().id, a.id);
        });
    }

    #[test]
    fn cleanup_preserves_user_headings_and_unpaired_markers() {
        with_test_env(|| {
            let path = day_path(today()).unwrap();
            let text = format!("{}\n\n\n\n{}\n", end_marker("x"),
                render_block(&test_section("a", today(), "## 碎片心得")));
            fs::write(&path, &text).unwrap();
            assert_eq!(remove_empty_sections(&path).unwrap(), 0);
            assert_eq!(fs::read_to_string(path).unwrap(), text);
        });
    }

    #[test]
    fn splice_replaces_own_block_and_preserves_others() {
        with_test_env(|| {
            let day = today();
            let path = day_path(day).unwrap();

            let a = test_section("aaa", day, "内容A");
            let b = test_section("bbb", day, "内容B");
            splice_section(&path, &a).unwrap();
            splice_section(&path, &b).unwrap();

            // 更新 A：B 的内容与块外内容保留
            let a2 = test_section("aaa", day, "内容A改");
            splice_section(&path, &a2).unwrap();

            let content = fs::read_to_string(&path).unwrap();
            assert!(content.contains("内容A改"));
            assert!(!content.contains("内容A\n")); // 旧 A 被替换
            assert!(content.contains("内容B"));
            // A 与 B 的块都在，且顺序为注册顺序
            let pos_a = content.find(&begin_marker("aaa")).unwrap();
            let pos_b = content.find(&begin_marker("bbb")).unwrap();
            assert!(pos_a < pos_b);
        });
    }

    #[test]
    fn splice_appends_when_marker_deleted_externally() {
        with_test_env(|| {
            let day = today();
            let path = day_path(day).unwrap();
            let a = test_section("aaa", day, "内容A");
            splice_section(&path, &a).unwrap();

            // 外部编辑：删掉标记行（保留其他内容）
            let mut external = fs::read_to_string(&path).unwrap();
            external = external.replace(&begin_marker("aaa"), "").replace(&end_marker("aaa"), "");
            external.push_str("\n外部添加的内容\n");
            fs::write(&path, &external).unwrap();

            let a2 = test_section("aaa", day, "内容A2");
            splice_section(&path, &a2).unwrap();
            let content = fs::read_to_string(&path).unwrap();
            assert!(content.contains("外部添加的内容"), "块外内容必须保留");
            assert!(content.contains("内容A2"), "新块必须追加");
            assert!(content.contains(&begin_marker("aaa")));
        });
    }

    #[test]
    fn remove_section_cleans_block() {
        with_test_env(|| {
            let day = today();
            let path = day_path(day).unwrap();
            let a = test_section("aaa", day, "");
            let b = test_section("bbb", day, "B");
            splice_section(&path, &a).unwrap();
            splice_section(&path, &b).unwrap();

            remove_section_from_file(&path, "aaa").unwrap();
            let content = fs::read_to_string(&path).unwrap();
            assert!(!content.contains(&begin_marker("aaa")));
            assert!(content.contains(&begin_marker("bbb")));
        });
    }

    #[test]
    fn concurrent_registers_and_saves_are_serialized() {
        with_test_env(|| {
            let state = std::sync::Arc::new(DailyState::new());
            let handles: Vec<_> = (0..6)
                .map(|i| {
                    let state = state.clone();
                    std::thread::spawn(move || {
                        let label = format!("frag-{i}");
                        let id = state.register(&label).unwrap();
                        for round in 0..10 {
                            state
                                .save(&label, &id.id, format!("窗口{i} 第{round}轮内容：{}", "x".repeat(20)))
                                .unwrap();
                        }
                        // 模拟关窗：非空内容保留块
                        state.unregister_by_label(&label);
                    })
                })
                .collect();
            for h in handles {
                h.join().unwrap();
            }

            let path = day_path(today()).unwrap();
            let content = fs::read_to_string(&path).unwrap();
            assert!(content.starts_with("# "));
            for i in 0..6 {
                assert!(
                    content.contains(&format!("窗口{i} 第9轮内容")),
                    "每个窗口最后的内容必须在文件中"
                );
            }
            // 6 个 begin 标记 = 6 个块
            assert_eq!(content.matches("<!-- qj:section:").count(), 6 * 2);
        });
    }

    #[test]
    fn empty_section_removed_on_unregister() {
        with_test_env(|| {
            let state = DailyState::new();
            let id = state.register("frag-x").unwrap();
            // 先写点东西再删掉：内容清空时块就应消失
            state.save("frag-x", &id.id, "临时".into()).unwrap();
            state.save("frag-x", &id.id, "".into()).unwrap();
            state.unregister_by_label("frag-x");
            let path = day_path(today()).unwrap();
            let content = fs::read_to_string(&path).unwrap_or_default();
            assert!(!content.contains("qj:section"), "空块应被移除");
            // 文件头保留（写过就有头）
            assert!(content.is_empty() || content.starts_with("# "));
        });
    }

    #[test]
    fn register_is_idempotent_per_label() {
        with_test_env(|| {
            let state = DailyState::new();
            let first = state.register("frag-y").unwrap();
            let second = state.register("frag-y").unwrap();
            assert_eq!(first.id, second.id, "重复注册必须返回同一 section");

            state.save("frag-y", &first.id, "内容X".into()).unwrap();
            let path = day_path(today()).unwrap();
            let content = fs::read_to_string(&path).unwrap();
            assert_eq!(
                content.matches("<!-- qj:section:").count(),
                2,
                "只应有一个块"
            );
        });
    }

    #[test]
    fn register_alone_leaves_no_file() {
        with_test_env(|| {
            let state = DailyState::new();
            state.register("frag-blank").unwrap();
            let path = day_path(today()).unwrap();
            assert!(
                !path.exists() || fs::read_to_string(&path).unwrap().trim().is_empty(),
                "只注册不输入时，不该在当日文件里留下任何块"
            );
            // 关闭窗口同样不该留东西
            state.unregister_by_label("frag-blank");
            assert!(!path.exists() || fs::read_to_string(&path).unwrap().trim().is_empty());
        });
    }

    #[test]
    fn save_writes_block_on_first_content_and_removes_on_blank() {
        with_test_env(|| {
            let state = DailyState::new();
            let id = state.register("frag-x").unwrap();
            let path = day_path(today()).unwrap();

            // 空白内容不落盘
            state.save("frag-x", &id.id, "   \n  ".into()).unwrap();
            assert!(!path.exists() || fs::read_to_string(&path).unwrap().trim().is_empty());

            // 有内容才写
            state.save("frag-x", &id.id, "第一段".into()).unwrap();
            let content = fs::read_to_string(&path).unwrap();
            assert!(content.contains("第一段"));

            // 再清空 → 块要被删掉，不能留空壳
            state.save("frag-x", &id.id, "".into()).unwrap();
            let content = fs::read_to_string(&path).unwrap_or_default();
            assert!(
                !content.contains(&id.id),
                "清空后块必须从文件里移除，否则每日碎片会出现空白页"
            );
        });
    }

    #[test]
    fn remove_empty_sections_keeps_content_blocks() {
        with_test_env(|| {
            let day = today();
            let path = day_path(day).unwrap();
            let a = test_section("aaa", day, "");
            let b = test_section("bbb", day, "有内容的块");
            let c = test_section("ccc", day, "");
            splice_section(&path, &a).unwrap();
            splice_section(&path, &b).unwrap();
            splice_section(&path, &c).unwrap();

            let removed = remove_empty_sections(&path).unwrap();
            assert_eq!(removed, 2, "两个空块应被移除");
            let content = fs::read_to_string(&path).unwrap();
            assert!(!content.contains(&begin_marker("aaa")));
            assert!(!content.contains(&begin_marker("ccc")));
            assert!(content.contains(&begin_marker("bbb")));
            assert!(content.contains("有内容的块"));
        });
    }
}
