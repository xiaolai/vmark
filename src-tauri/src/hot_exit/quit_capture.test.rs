//! Tests for `quit_capture.rs`: the session sanitizer, the per-window
//! replace, the prior-file undo, the wire payload, and the barrier inputs a
//! recapture reads (the barrier's own decisions: `quit_barrier.test.rs`).
//! Included via `#[path]`; everything here is pure (no AppHandle).

use super::*;
use crate::hot_exit::quit_barrier::{Barrier, SettledTab};
use crate::hot_exit::session::{
    DocumentState, HistoryCheckpoint, TabState, UiState, WindowState, WorkspaceInstanceState,
    SCHEMA_VERSION,
};

#[test]
fn recapture_inputs_carry_the_written_session_and_every_resolution() {
    let mut b = Barrier::default();
    assert!(b.begin(&HashSet::from(["main".to_string()])).is_empty());
    let res = Resolution {
        discarded_tab_ids: vec!["t1".to_string()],
        settled: Vec::new(),
    };
    let steps = b.ready("main", res.clone());
    let [Step::Capture(job)] = steps.as_slice() else {
        panic!("the only target being ready starts the capture");
    };
    let gen = job.generation;
    b.set_prior(gen, Prior::default());
    b.record_write(gen, make_session(&["main"]));
    let inputs = b.capture_inputs(gen).expect("live");
    assert!(!inputs.first_write);
    assert_eq!(inputs.base.map(|s| s.windows.len()), Some(1));
    assert_eq!(inputs.resolutions.get("main"), Some(&res));
}

// --- Session fixtures --------------------------------------------------------

fn make_tab(id: &str, file_path: Option<&str>, content: &str, saved: &str) -> TabState {
    let checkpoint = HistoryCheckpoint {
        markdown: content.to_string(),
        mode: "source".to_string(),
        cursor_info: None,
        timestamp: 1,
    };
    TabState {
        id: id.to_string(),
        file_path: file_path.map(str::to_string),
        title: id.to_string(),
        is_pinned: false,
        document: DocumentState {
            content: content.to_string(),
            saved_content: saved.to_string(),
            is_dirty: content != saved,
            is_missing: false,
            is_divergent: false,
            line_ending: "\n".to_string(),
            cursor_info: None,
            last_modified_timestamp: None,
            is_untitled: file_path.is_none(),
            untitled_number: None,
            is_read_only: false,
            undo_history: vec![checkpoint.clone()],
            redo_history: vec![checkpoint],
            mode: None,
            hard_break_style: None,
            last_disk_content: None,
        },
        format_id: "markdown".to_string(),
        editing_enabled: true,
        active_schema_id: None,
    }
}

fn make_window(label: &str, tabs: Vec<TabState>) -> WindowState {
    WindowState {
        window_label: label.to_string(),
        is_main_window: label == "main",
        active_tab_id: tabs.first().map(|t| t.id.clone()),
        tabs,
        ui_state: UiState {
            sidebar_visible: true,
            sidebar_width: 260,
            outline_visible: false,
            sidebar_view_mode: "files".to_string(),
            status_bar_visible: true,
            source_mode_enabled: false,
            focus_mode_enabled: false,
            typewriter_mode_enabled: false,
            terminal_visible: false,
            terminal_height: 250,
        },
        geometry: None,
        workspace_instance_ids: Vec::new(),
        active_workspace_instance_id: None,
        workspace_instances: Vec::new(),
        ui_state_by_instance: None,
        closed_tab_scopes: None,
        browser_session: None,
    }
}

fn make_session(labels: &[&str]) -> SessionData {
    SessionData {
        version: SCHEMA_VERSION,
        timestamp: 1,
        vmark_version: "0.0.0-test".to_string(),
        windows: labels
            .iter()
            .map(|l| {
                make_window(
                    l,
                    vec![make_tab(&format!("{l}-t"), Some("/a.md"), "x", "x")],
                )
            })
            .collect(),
        workspace: None,
    }
}

fn instance(tab_ids: &[&str], closed: &[&str], active: Option<&str>) -> WorkspaceInstanceState {
    WorkspaceInstanceState {
        workspace_instance_id: "ws-1".to_string(),
        kind: "folder".to_string(),
        root_id: None,
        root_path: None,
        display_name: "ws".to_string(),
        owner_window_label: "main".to_string(),
        created_from: "test".to_string(),
        active_tab_id: active.map(str::to_string),
        tab_ids: tab_ids.iter().map(|s| s.to_string()).collect(),
        closed_tab_ids: closed.iter().map(|s| s.to_string()).collect(),
        unavailable_root: false,
    }
}

fn resolutions(
    label: &str,
    discarded: &[&str],
    settled: &[(&str, &str)],
) -> HashMap<String, Resolution> {
    let res = Resolution {
        discarded_tab_ids: discarded.iter().map(|s| s.to_string()).collect(),
        settled: settled
            .iter()
            .map(|(id, content)| SettledTab {
                tab_id: id.to_string(),
                content: content.to_string(),
            })
            .collect(),
    };
    HashMap::from([(label.to_string(), res)])
}

// --- sanitize_session --------------------------------------------------------

#[test]
fn a_discarded_file_tab_is_restored_at_its_saved_text() {
    let mut s = make_session(&[]);
    s.windows.push(make_window(
        "main",
        vec![make_tab("t1", Some("/a.md"), "edited", "saved")],
    ));
    sanitize_session(&mut s, &resolutions("main", &["t1"], &[]));
    let doc = &s.windows[0].tabs[0].document;
    assert_eq!(doc.content, "saved");
    assert!(!doc.is_dirty);
    assert!(doc.undo_history.is_empty() && doc.redo_history.is_empty());
}

#[test]
fn a_discarded_untitled_tab_is_dropped_and_every_id_list_follows() {
    let mut s = make_session(&[]);
    let mut w = make_window(
        "main",
        vec![
            make_tab("u1", None, "scratch", ""),
            make_tab("t2", Some("/b.md"), "b", "b"),
        ],
    );
    w.workspace_instances = vec![instance(&["u1", "t2"], &["u1", "old"], Some("u1"))];
    s.windows.push(w);
    sanitize_session(&mut s, &resolutions("main", &["u1"], &[]));
    let w = &s.windows[0];
    assert_eq!(w.tabs.len(), 1);
    assert_eq!(w.active_tab_id.as_deref(), Some("t2"));
    let ws = &w.workspace_instances[0];
    assert_eq!(ws.tab_ids, vec!["t2".to_string()]);
    assert_eq!(ws.closed_tab_ids, vec!["old".to_string()]);
    assert_eq!(ws.active_tab_id.as_deref(), Some("t2"));
}

#[test]
fn dropping_the_only_tab_leaves_no_active_tab() {
    let mut s = make_session(&[]);
    s.windows.push(make_window(
        "main",
        vec![make_tab("u1", None, "scratch", "")],
    ));
    sanitize_session(&mut s, &resolutions("main", &["u1"], &[]));
    assert!(s.windows[0].tabs.is_empty());
    assert_eq!(s.windows[0].active_tab_id, None);
}

#[test]
fn a_settled_tab_holding_its_saved_bytes_is_clean() {
    let mut s = make_session(&[]);
    s.windows.push(make_window(
        "main",
        vec![make_tab("t1", Some("/a.md"), "on disk", "normalized")],
    ));
    sanitize_session(&mut s, &resolutions("main", &[], &[("t1", "on disk")]));
    let doc = &s.windows[0].tabs[0].document;
    assert!(!doc.is_dirty);
    assert_eq!(doc.saved_content, "on disk");
}

#[test]
fn a_settled_tab_edited_since_its_save_stays_dirty() {
    let mut s = make_session(&[]);
    s.windows.push(make_window(
        "main",
        vec![make_tab("t1", Some("/a.md"), "newer", "saved")],
    ));
    sanitize_session(&mut s, &resolutions("main", &[], &[("t1", "older")]));
    let doc = &s.windows[0].tabs[0].document;
    assert!(doc.is_dirty);
    assert_eq!(doc.content, "newer");
}

#[test]
fn resolutions_apply_only_to_their_own_window() {
    let mut s = make_session(&[]);
    s.windows.push(make_window(
        "doc-1",
        vec![make_tab("t1", Some("/a.md"), "edited", "saved")],
    ));
    sanitize_session(&mut s, &resolutions("main", &["t1"], &[]));
    assert_eq!(s.windows[0].tabs[0].document.content, "edited");
}

// --- replace_window ----------------------------------------------------------

#[test]
fn replace_window_swaps_one_window_in_place() {
    let base = make_session(&["main", "doc-1", "doc-2"]);
    let mut fresh = make_session(&["doc-1"]);
    fresh.windows[0].tabs[0].document.content = "fresh".to_string();
    fresh.timestamp = 99;
    let merged = replace_window(base, fresh, "doc-1");
    let labels: Vec<_> = merged
        .windows
        .iter()
        .map(|w| w.window_label.as_str())
        .collect();
    assert_eq!(labels, vec!["main", "doc-1", "doc-2"]);
    assert_eq!(merged.windows[1].tabs[0].document.content, "fresh");
    assert_eq!(merged.timestamp, 99);
}

#[test]
fn replace_window_drops_a_window_the_fresh_capture_lacks() {
    let base = make_session(&["main", "doc-1"]);
    let merged = replace_window(base, make_session(&["main"]), "doc-1");
    assert_eq!(merged.windows.len(), 1);
    assert_eq!(merged.windows[0].window_label, "main");
}

#[test]
fn replace_window_appends_a_window_the_base_lacked() {
    let merged = replace_window(make_session(&["main"]), make_session(&["doc-9"]), "doc-9");
    assert_eq!(merged.windows.len(), 2);
}

// --- snapshot_prior / restore_prior -----------------------------------------

#[test]
fn restore_puts_back_both_prior_files_byte_for_byte() {
    let dir = tempfile::tempdir().unwrap();
    let (session, backup) = (
        dir.path().join("session.json"),
        dir.path().join("session.prev.json"),
    );
    std::fs::write(&session, b"S0").unwrap();
    std::fs::write(&backup, b"P0").unwrap();
    let prior = snapshot_prior(&session, &backup).unwrap();
    std::fs::write(&session, b"W2").unwrap();
    std::fs::write(&backup, b"W1").unwrap();
    restore_prior(&session, &backup, &prior).unwrap();
    assert_eq!(std::fs::read(&session).unwrap(), b"S0");
    assert_eq!(std::fs::read(&backup).unwrap(), b"P0");
}

#[test]
fn restore_removes_only_files_that_did_not_exist_before() {
    let dir = tempfile::tempdir().unwrap();
    let (session, backup) = (
        dir.path().join("session.json"),
        dir.path().join("session.prev.json"),
    );
    std::fs::write(&backup, b"P0").unwrap();
    let prior = snapshot_prior(&session, &backup).unwrap();
    assert_eq!(prior.session, None);
    std::fs::write(&session, b"W1").unwrap();
    restore_prior(&session, &backup, &prior).unwrap();
    assert!(!session.exists(), "the attempt's own file is removed");
    assert_eq!(
        std::fs::read(&backup).unwrap(),
        b"P0",
        "the pre-existing backup survives"
    );
}

#[test]
fn restore_with_nothing_on_disk_is_a_no_op() {
    let dir = tempfile::tempdir().unwrap();
    let (session, backup) = (
        dir.path().join("session.json"),
        dir.path().join("session.prev.json"),
    );
    restore_prior(&session, &backup, &Prior::default()).unwrap();
    assert!(!session.exists() && !backup.exists());
}

// --- wire format ---------------------------------------------------------------

#[test]
fn resolved_payload_parses_from_the_frontend_shape() {
    let parsed: Resolved = serde_json::from_str(
        r#"{"label":"main","discardedTabIds":["a"],"settled":[{"tabId":"b","content":"c"}]}"#,
    )
    .unwrap();
    assert_eq!(parsed.label, "main");
    assert_eq!(parsed.resolution.discarded_tab_ids, vec!["a".to_string()]);
    assert_eq!(parsed.resolution.settled[0].tab_id, "b");
}

#[test]
fn resolved_payload_without_label_is_rejected() {
    assert!(serde_json::from_str::<Resolved>(r#"{"discardedTabIds":[]}"#).is_err());
}
