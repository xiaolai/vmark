//! Tests for the `main` window rebuild sequence.
//!
//! `main` is a fixed label that is reused after the original window is
//! destroyed, so the rebuild is the one moment at which the label exists while
//! no window instance does. #1784: a browser open arriving in that gap must not
//! be admitted into the replacement's lifetime.
//!
//! `tauri::test` does not exist on Windows (see Cargo.toml's target-specific
//! dev-dependency); every mock-runtime test in this crate is gated to match.

#![cfg(not(target_os = "windows"))]

use super::*;
use crate::browser::registry::{BrowserError, BrowserRegistry};
use crate::browser::surface::BrowserSurface;
use crate::browser::teardown::destroy_window;
use crate::window_manager::document_windows::build_document_window;
use crate::window_manager::Ensured;
use tauri::Manager;

fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("build mock app")
}

fn browser_registry<M: Manager<tauri::test::MockRuntime>>(
    app: &M,
) -> std::sync::MutexGuard<'_, BrowserRegistry> {
    app.state::<BrowserSurface>()
        .inner()
        .registry
        .lock()
        .expect("the registry lock is never poisoned in this test")
}

fn label_closed<M: Manager<tauri::test::MockRuntime>>(app: &M, label: &str) -> bool {
    browser_registry(app).window_closed(label)
}

/// #1784 — the label stays tombstoned for the whole build. A late open from
/// the dying instance must be refused there instead of being registered under
/// the reused label; the replacement's own opens are admitted after the build.
/// The builder is the one place a test can stand between the teardown and the
/// successful build.
#[test]
fn a_tab_open_during_a_successful_rebuild_is_refused_until_the_replacement_exists() {
    let app = mock_app();
    app.manage(BrowserSurface::default());

    destroy_window(app.handle(), MAIN_LABEL);
    assert!(label_closed(&app, MAIN_LABEL), "closed by the teardown");

    let rebuilt = rebuild_main_window(app.handle(), "/".to_string(), |app, label, url| {
        assert_eq!(
            browser_registry(app).create("late", MAIN_LABEL),
            Err(BrowserError::WindowClosed(MAIN_LABEL.into())),
            "the replacement does not exist yet, so a late open must not register"
        );
        build_document_window(app, label, url, None)
    })
    .expect("the injected builder succeeds");
    assert!(matches!(rebuilt, Ensured::Created(_)));

    assert!(
        !label_closed(&app, MAIN_LABEL),
        "the successful build reopens the label for the replacement"
    );
    assert!(
        !browser_registry(&app).contains("late"),
        "the refused tab left no entry"
    );
    browser_registry(&app)
        .create("new", MAIN_LABEL)
        .expect("the replacement can register a tab");
}
