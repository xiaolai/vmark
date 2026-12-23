//! Windows native print dialog — `ICoreWebView2_16::ShowPrintUI`.
//!
//! Purpose: split from `windows.rs` so each stays under the size limit, and
//! because a dialog is a different concern from writing a file — this path
//! renders into a VISIBLE window and hands control to the user, where export
//! renders off-screen and completes on its own.
//!
//! Dialog kind: SYSTEM, not BROWSER. The browser print preview is drawn
//! inside the webview control and confined to the control's bounds
//! (WebView2Feedback #3350 / #3798); on a common 1080p display at 125%
//! scaling the window cannot be sized to show one full A4 sheet on screen,
//! so the preview truncated the document (#1808). The SYSTEM dialog shows no
//! preview in the webview (WebView2Feedback #5744), but it prints through the
//! same pipeline `PrintToPdf` uses for export, which produces the correct
//! paginated output.
//!
//! The SYSTEM dialog is modal and `ShowPrintUI` blocks the UI thread until
//! the user dismisses it. `shown` is signalled and the timeout teardown
//! disarmed BEFORE the call, so the bounded wait ends as the dialog opens and
//! the timeout cannot close the window from under the live dialog; `settle`
//! runs after the call returns. WebView2 reports nothing about the user's
//! choice: no completion handler and no status. The interface's `Print` and
//! `PrintToPdf` do report a `COREWEBVIEW2_PRINT_STATUS`, but neither shows a
//! dialog, so they cannot replace this. Windows is the one platform that
//! cannot say what the user then chose; macOS and Linux can.
//!
//! The window, the one-shot navigation and every failure's cleanup are
//! `windows_nav.rs`'s, shared with export: the
//! completion is matched by the navigation id its start reported, the sink
//! is claimed before the UI is shown, and a caller whose bounded wait
//! ends before that claim closes the window. This file keeps what is
//! print's own: showing the print UI once the document loaded.
//!
//! @coordinates-with windows_nav.rs — builds, navigates and hands over the loaded webview
//! @coordinates-with windows.rs — shares the error helpers
//! @coordinates-with outcome.rs — `from_show_print_ui`
//! @module pdf_export/renderer/windows_print

use std::sync::Arc;

use tauri::AppHandle;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_16, COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM,
};
use windows_core::Interface;

use crate::command_error::CommandError;

use super::outcome::PrintOutcome;
use super::windows::{close, com_error};
use super::windows_nav::navigate_once;
use super::RenderSink;

/// Show the system print dialog for the rendered document.
///
/// Signals `shown` just before the modal dialog opens, then settles with
/// `unknown` once `ShowPrintUI` returns (after the user dismisses it):
/// WebView2 reports nothing about the choice after that point, so nothing
/// more definite would be true.
pub(super) fn print_on_main_thread(
    app: &AppHandle,
    html_path: &str,
    _read_access_dir: &str,
    sink: Arc<RenderSink<PrintOutcome>>,
) {
    if let Err(e) = start_print(app, html_path, sink.clone()) {
        sink.settle(Err(e));
    }
}

fn start_print(
    app: &AppHandle,
    html_path: &str,
    sink: Arc<RenderSink<PrintOutcome>>,
) -> Result<(), CommandError> {
    // Translated. This is not a hidden helper: the window
    // is VISIBLE behind the print dialog and its title is what the user reads
    // in the task bar and the Alt-Tab switcher, so an English literal here is
    // the one untranslated string on an otherwise localized surface.
    let title = rust_i18n::t!("window.print.title");
    // Visible: a print dialog with no window behind it is disorienting, and
    // the user needs somewhere to see what they are printing.
    navigate_once(
        app,
        html_path,
        true,
        &title,
        sink,
        Box::new(|core, app, label, sink| {
            // The SYSTEM dialog is modal: `ShowPrintUI` blocks this UI thread
            // until the user dismisses it. Disarm the timeout teardown and
            // signal `shown` BEFORE the call, so the bounded wait ends as the
            // dialog opens and the timeout cannot close the window from under
            // the live dialog; `settle` runs after the call returns. (The sink
            // was already claimed by the navigation gate, so `wait.rs` leaves
            // a claimed dialog alone regardless; disarming makes the window's
            // survival independent of that ordering.)
            sink.teardown.disarm();
            sink.shown();
            let outcome = core
                .cast::<ICoreWebView2_16>()
                // SAFETY: `v` is a live `ICoreWebView2_16` (`cast` is a checked
                // `QueryInterface`), called on its own UI thread with a valid
                // dialog-kind constant.
                .and_then(|v| unsafe { v.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM) })
                .map_err(|e| com_error("ShowPrintUI", &e))
                .map(|()| PrintOutcome::from_show_print_ui());
            // On FAILURE close; on success deliberately do not. The window
            // is visible and the user is now looking at a print dialog over
            // it — closing it from under them would take the dialog with
            // it. They dismiss it themselves, which is ordinary window
            // behaviour.
            if outcome.is_err() {
                close(app, label);
            }
            // Settled once the modal call has returned. There is no later
            // signal to wait for on this platform.
            sink.settle(outcome);
        }),
    )
}
