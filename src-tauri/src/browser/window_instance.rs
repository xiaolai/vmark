//! Window-instance liveness for browser tab registration.
//!
//! A tab is registered under the label of the window that invoked the command.
//! For `"main"` that label outlives every individual window: close and reopen
//! reuse it, so a label alone cannot tell a registration from the live instance
//! apart from one still in flight from an instance that has already been
//! destroyed or replaced. This Tauri version exposes no public per-instance
//! `WindowId` on `WebviewWindow`, but every window accessor dispatches to the
//! runtime keyed by
//! the handle's internal, per-instance id, and the runtime drops the message once
//! that window is gone. A harmless getter therefore answers exactly the question
//! the registry cannot: did the INVOKING handle outlive its window?
//!
//! Only the `Result` is read. A hidden-but-live window answers `Ok(false)` and
//! must still be admitted, so visibility itself is never part of the decision.
//!
//! @coordinates-with browser/commands.rs — `browser_create` admits a tab only
//! @coordinates-with browser/ai_commands.rs — `browser_ai_create` admits one too
//! @module browser/window_instance

use crate::browser::ai_guards::lock_failure;
use crate::browser::registry::BrowserError;
use crate::browser::surface::BrowserSurface;
use crate::command_error::CommandError;

/// The invoking window's label, plus the window-instance generation in force
/// when it was OBSERVED.
///
/// The generation is sampled BEFORE the liveness probe on purpose: the registry
/// re-checks it under the same guard as the registration, so a teardown landing
/// between the probe and the write refuses the tab instead of binding it to the
/// replacement that now owns the reused label. (A handle that was already stale
/// before the sample is caught by the probe itself.)
pub(crate) fn observe_invoking_window(
    state: &BrowserSurface,
    webview: &tauri::WebviewWindow,
) -> Result<(String, u64), CommandError> {
    let label = webview.label().to_string();
    let window_instance = {
        let reg = state.registry.lock().map_err(lock_failure)?;
        reg.window_instance(&label)
    };
    require_live_window(webview)?;
    Ok((label, window_instance))
}

/// Refuse a command whose INVOKING window instance is no longer live.
///
/// A handle whose window has been destroyed or replaced reports the same
/// `WindowClosed` the registry uses for a tombstoned label, so the caller sees
/// one refusal class (`window-gone`) rather than two spellings of "this window
/// is not there any more".
fn require_live_window(webview: &tauri::WebviewWindow) -> Result<(), CommandError> {
    require_live_window_with(webview.label(), || webview.is_visible())
}

fn require_live_window_with(
    label: &str,
    probe: impl FnOnce() -> Result<bool, tauri::Error>,
) -> Result<(), CommandError> {
    match probe() {
        Ok(_) => Ok(()),
        Err(_) => Err(BrowserError::WindowClosed(label.to_string()).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command_error::ErrorCode;

    #[test]
    fn a_live_window_is_admitted_whether_or_not_it_is_visible() {
        for visible in [true, false] {
            require_live_window_with("main", || Ok(visible)).expect("a live instance");
        }
    }

    #[test]
    fn a_handle_whose_window_instance_is_gone_is_refused_as_window_closed() {
        let error = require_live_window_with("main", || Err(tauri::Error::FailedToReceiveMessage))
            .expect_err("a dead instance must not register a tab");
        assert_eq!(error.code(), ErrorCode::NotFound);
        assert_eq!(
            error.detail(),
            Some(&serde_json::json!({ "kind": "window-gone", "windowLabel": "main" }))
        );
    }
}
