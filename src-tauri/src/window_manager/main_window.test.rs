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

/// The rebuild's single success branch must clear BOTH tombstones. Removing
/// either reopen fails here: without the browser one the replacement's tabs
/// are refused as `WindowClosed`; without the journal one every base it
/// registers is refused, so its text becomes collectable.
///
/// Drives the production path (`ensure_main_window`), not the injected
/// builder, so a caller of the shared rebuild helper is what is pinned.
#[test]
fn a_successful_rebuild_reopens_the_browser_and_journal_labels() {
    use crate::agent_journal::ids::DocId;
    use crate::agent_journal::record::ObservedRef;
    use crate::agent_journal::service::{self, start, AgentJournalState};

    let app = mock_app();
    app.manage(BrowserSurface::default());
    let data = tempfile::tempdir().expect("tempdir");
    let state = AgentJournalState::default();
    state.finish(Ok(start(data.path()).expect("the journal starts")));
    app.manage(state);
    let writer = app
        .state::<AgentJournalState>()
        .writer()
        .expect("the journal is ready");

    // The old main is gone: no window holds the label, so its teardown closes
    // the label in both places, exactly as the app's `Destroyed` handler does.
    destroy_window(app.handle(), MAIN_LABEL);
    service::release_window_label(app.handle(), MAIN_LABEL);
    assert!(label_closed(&app, MAIN_LABEL), "browser label tombstoned");
    let base_admitted = || {
        writer.register_window_base("main/t1@new", DocId::new(), ObservedRef::Genesis);
        writer.lock().window_bases.contains_key("main/t1@new")
    };
    assert!(!base_admitted(), "journal label tombstoned");

    let rebuilt = ensure_main_window(app.handle(), None).expect("the rebuild succeeds");
    assert!(matches!(rebuilt, Ensured::Created(_)));

    assert!(
        !label_closed(&app, MAIN_LABEL),
        "the replacement can register a tab"
    );
    assert!(base_admitted(), "the replacement can register a base again");
}
