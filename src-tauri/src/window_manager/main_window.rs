//! The `main` window's fixed-label lifecycle: rebuilding it after the original
//! was destroyed, and the teardown/queue/journal ordering around that build.
//!
//! Purpose: split out of `document_windows.rs`, which had reached the 300-line
//! cap. The document-window builders and this rebuild share only
//! `build_document_window`; keeping the fixed label's state transitions
//! together leaves the document-window grammar in one place.
//!
//! `main` is a fixed label rebuilt into a TOMBSTONED slot: the old window's
//! teardown closes the label in the browser registry and the agent journal, and
//! only a successful build may clear it. [`finish_main_rebuild`] is the one
//! place that clears both, called by the one private rebuild path
//! ([`rebuild_main`]). A success that skipped it would leave `main`
//! permanently tombstoned and silently refuse every browser open.
//!
//! @coordinates-with document_windows.rs — the only caller of its builder
//! @module window_manager/main_window

use super::document_windows::build_document_window;
use super::window_url::build_window_url;
use super::{ensure_window, Ensured, FileOpenStore, QueueOwner};
use tauri::{AppHandle, Runtime, WebviewWindow};

/// The first document window's label. It owns the process-wide cold-start
/// queue; every document window can receive targeted hot opens.
pub(crate) const MAIN_LABEL: &str = "main";

/// Make sure a "main" window exists, building one when the original was
/// destroyed (a file opened from Finder, the Dock icon, a second launch).
///
/// Check-and-build is one step (`ensure_window`): `main` is a fixed label that
/// several paths ask for at once, and building it twice would put two windows
/// on screen under one name. The caller is told which case it got.
///
/// `workspace_root` lets the dock-icon-reopen path restore the user's last
/// workspace — without it the new window's WindowContext would explicitly
/// clear any persisted workspace state. It applies only when this call builds.
pub(crate) fn ensure_main_window<R: Runtime>(
    app: &AppHandle<R>,
    workspace_root: Option<&str>,
) -> Result<Ensured<R>, tauri::Error> {
    let url = build_window_url(None, workspace_root);
    rebuild_main(app, url, |app, label, url| {
        build_document_window(app, label, url, None)
    })
}

/// The rebuild sequence `ensure_main_window` runs, with the window builder
/// injected. Production passes `build_document_window`; the test that must
/// drive a build FAILURE passes a builder that returns an error, because
/// `MockRuntime`'s `create_window` is infallible.
///
/// TEST-ONLY so production has exactly ONE rebuild entry point
/// ([`rebuild_main`], private to this module): a new production caller cannot
/// hand this sequence a builder that skips [`finish_main_rebuild`]. Kept
/// `pub(crate)` only so `document_windows.test.rs` (a descendant module) can
/// reach it through the re-export.
#[cfg(test)]
pub(crate) fn rebuild_main_window<R, B>(
    app: &AppHandle<R>,
    url: String,
    build: B,
) -> Result<Ensured<R>, tauri::Error>
where
    R: Runtime,
    B: FnOnce(&AppHandle<R>, &str, String) -> Result<WebviewWindow<R>, tauri::Error>
        + Send
        + 'static,
{
    rebuild_main(app, url, build)
}

/// Build `main`, tearing the old instance's state down first and finishing
/// every outcome through [`finish_main_rebuild`]. Private: every rebuild must
/// come through here so no successful build can skip the label reopen.
fn rebuild_main<R, B>(app: &AppHandle<R>, url: String, build: B) -> Result<Ensured<R>, tauri::Error>
where
    R: Runtime,
    B: FnOnce(&AppHandle<R>, &str, String) -> Result<WebviewWindow<R>, tauri::Error>
        + Send
        + 'static,
{
    ensure_window(app, MAIN_LABEL, move |app, label| {
        // A new main has not mounted yet: opens that arrive from here on are
        // queued until its frontend drains them. Marked before the build, so
        // the new window cannot drain first and then be marked booting again.
        let store = super::file_open_state(app);
        store.lock().owner = QueueOwner::Booting;
        // The OLD main's `Destroyed` handler may not have run yet: Tauri drops a
        // destroyed window before dispatching the event, so at this point no
        // live window holds the label while the old instance's tabs and grants
        // are still registered under it. When that handler lands later it
        // finds the replacement and must leave its tabs alone, so the old
        // state has to be torn down HERE. No window holds the label (the
        // builder only runs after `ensure_window` found none), so
        // `destroy_window` takes the full teardown path; it forgets the old
        // tabs/grants and tombstones the label.
        crate::browser::teardown::destroy_window(app, label);
        // The label stays tombstoned for the whole build. Reusing `"main"`
        // means the label exists while no window instance does, and a late
        // `browser_create` from the dying instance must not be admitted into
        // the replacement's lifetime. The label is reopened only once the
        // build has produced the replacement (below); its page cannot run
        // until this main-thread closure returns, so no legitimate open is
        // refused.
        let built = build(app, label, url);
        finish_main_rebuild(app, &store, label, &built);
        built
    })
}

/// Close out one attempt to build `main` — the ONE place both tombstones a
/// rebuild creates are cleared, and only once the build has succeeded.
///
/// The label must stay tombstoned for the whole build: no window instance
/// holds it, so a late open from the dying instance must be refused. The
/// replacement exists only on success, so this is the only branch that may
/// admit it. Both reopens run here, on the main-thread build task, before it
/// returns and the new page can capture. Every successful rebuild must reach
/// this function; one that skipped it would leave `main` permanently
/// tombstoned and silently refuse every browser open.
fn finish_main_rebuild<R: Runtime>(
    app: &AppHandle<R>,
    store: &FileOpenStore,
    label: &str,
    built: &Result<WebviewWindow<R>, tauri::Error>,
) {
    if built.is_err() {
        // Nothing is booting after all; do not leave opens waiting for it.
        store.lock().owner = QueueOwner::Settled;
        // The label was never reopened. Drain anything that raced the
        // teardown anyway, so a failed rebuild leaves no browser entry
        // behind: with no window under the label this is the full path.
        crate::browser::teardown::destroy_window(app, label);
        return;
    }
    // The replacement exists, so admit tabs under a new window-instance
    // generation (the teardown advanced it).
    crate::browser::teardown::reopen_window(app, label);
    // An old main's release tombstoned the label in the journal. Reopened
    // after the build, on this main-thread task, so a release that ran before
    // or during the build is undone before the new page can capture; one that
    // runs later sees this window and reopens it itself
    // (`service::release_window_label`).
    crate::agent_journal::service::reopen_window_label(app, label);
}

#[cfg(test)]
#[path = "main_window.test.rs"]
mod tests;
