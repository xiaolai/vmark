//! Tests for `commands.rs`: the recent-list commands on Tauri's mock runtime,
//! and the error class a menu-tree failure maps to.
//!
//! Only the no-menu path runs here. Building any menu item on macOS goes through
//! muda, which panics unless it is on the process main thread, and test threads
//! never are; the row layout itself is covered by `dynamic_layout.test.rs`.
//!
//! The recent snapshots are process-wide statics that `snapshots.test.rs` also
//! writes and reads on parallel test threads. Every call here therefore writes
//! exactly the lists that file uses (`/a.md`, `/b.md` and `/ws`), so no
//! interleaving can change what either file reads back.

use tauri::test::MockRuntime;
use tauri::App;

use super::{recent_files, recent_workspaces};
use crate::menu::{get_recent_file_path, get_recent_workspace_path};

/// The file list `snapshots.test.rs` also writes (see the header).
fn files() -> Vec<String> {
    vec!["/a.md".to_string(), "/b.md".to_string()]
}

/// The workspace list `snapshots.test.rs` also writes (see the header).
fn workspaces() -> Vec<String> {
    vec!["/ws".to_string()]
}

fn mock_app() -> App<MockRuntime> {
    tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("build mock app")
}

#[test]
fn with_no_menu_yet_the_recent_commands_succeed_and_keep_the_snapshot() {
    let app = mock_app();
    let handle = app.handle();
    assert!(handle.menu().is_none());

    assert!(recent_files(handle, files()).is_ok());
    assert!(recent_workspaces(handle, workspaces()).is_ok());

    // The click handler resolves rows from the snapshot even before a menu exists.
    assert_eq!(get_recent_file_path(1).as_deref(), Some("/b.md"));
    assert_eq!(get_recent_workspace_path(0).as_deref(), Some("/ws"));
}

#[test]
fn a_menu_tree_failure_is_reported_as_internal() {
    let error = super::menu_tree_error("menu item was removed");
    assert_eq!(error.code().as_str(), "internal");
    assert_eq!(error.message(), "menu item was removed");
}
