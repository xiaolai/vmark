//! # Quit capture — hot exit on an ordinary quit
//!
//! Purpose: snapshot the whole multi-window session when the user quits (Cmd+Q,
//! Save All and Quit, the tray, an OS `ExitRequested`), so the next launch
//! restores it through the same `checkAndRestoreSession` path an update
//! restart uses.
//!
//! Pipeline: `quit::start_quit_in` → [`begin`] opens the barrier for the
//! attempt's target windows → each window resolves its unsaved documents and
//! emits `quit:window-resolved` with what it discarded and what it saved →
//! once every target is ready (or gone), ONE capture runs, the user's choices
//! are applied to it ([`sanitize_session`]) and it is written → each window is
//! told `quit:capture-finished { proceed: true }` and closes.
//!
//! Key decisions:
//!   - Two phases: the capture runs only after EVERY window has finished its
//!     prompts (no document is captured mid-decision), and before ANY window is
//!     destroyed (no window is missing from the snapshot).
//!   - Discarded documents are captured as discarded: a file tab at its saved
//!     text, history dropped (the history holds the discarded edits); an
//!     untitled one not at all.
//!   - A window that comes back after the capture (an edit landed while it
//!     waited and it prompted again) is recaptured on its own and swapped into
//!     the written session; windows already closing are never re-read.
//!   - A cancelled quit leaves the disk as it found it: the session file and
//!     its backup are read before the first write and put back byte for byte,
//!     or removed if they did not exist. No pre-existing file is deleted.
//!   - A failed capture or write never holds the quit: by then every document
//!     is saved or deliberately discarded, so only the layout is at stake.
//!   - The barrier is a static: `cancel_quit` is a command with no AppHandle,
//!     and the quit bookkeeping it extends is static for the same reason.
//!
//! @coordinates-with src-tauri/src/hot_exit/quit_barrier.rs — the barrier's decisions
//! @coordinates-with src-tauri/src/quit.rs — opens, cancels and shrinks the barrier
//! @coordinates-with src/services/windowClose/windowCloseFlow.ts — the window side

use super::coordinator::{capture_session, hot_exit};
use super::quit_barrier::{Barrier, CaptureJob, Prior, Resolution, SettledTab, Step};
use super::session::SessionData;
use super::storage::{get_backup_session_path, get_session_path, write_session_atomic};
use crate::command_error::CommandError;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter};

/// Rust → webview: `{ label, proceed }` — close now, or stay open (quit cancelled).
pub const EVENT_CAPTURE_FINISHED: &str = "quit:capture-finished";

/// The `quit:capture-finished` payload.
#[derive(Serialize, Clone)]
struct Finished<'a> {
    label: &'a str,
    proceed: bool,
}

/// Apply each window's close decisions to its captured state.
pub fn sanitize_session(session: &mut SessionData, resolutions: &HashMap<String, Resolution>) {
    for window in &mut session.windows {
        let Some(res) = resolutions.get(&window.window_label) else {
            continue;
        };
        let discarded: HashSet<&str> = res.discarded_tab_ids.iter().map(String::as_str).collect();
        let dropped: HashSet<String> = window
            .tabs
            .iter()
            .filter(|t| t.file_path.is_none() && discarded.contains(t.id.as_str()))
            .map(|t| t.id.clone())
            .collect();
        window.tabs.retain(|t| !dropped.contains(&t.id));
        for tab in &mut window.tabs {
            let doc = &mut tab.document;
            if discarded.contains(tab.id.as_str()) {
                doc.content = doc.saved_content.clone();
                doc.is_dirty = false;
                doc.undo_history.clear();
                doc.redo_history.clear();
            } else if res
                .settled
                .iter()
                .any(|s| s.tab_id == tab.id && s.content == doc.content)
            {
                doc.saved_content = doc.content.clone();
                doc.is_dirty = false;
            }
        }
        let first = window.tabs.first().map(|t| t.id.clone());
        repoint(&mut window.active_tab_id, &dropped, first);
        for ws in &mut window.workspace_instances {
            ws.tab_ids.retain(|id| !dropped.contains(id));
            ws.closed_tab_ids.retain(|id| !dropped.contains(id));
            let first = ws.tab_ids.first().cloned();
            repoint(&mut ws.active_tab_id, &dropped, first);
        }
    }
}

fn repoint(active: &mut Option<String>, dropped: &HashSet<String>, fallback: Option<String>) {
    if active.as_ref().is_some_and(|id| dropped.contains(id)) {
        *active = fallback;
    }
}

/// `base` with window `label` taken from `fresh` (in place; dropped if absent).
pub fn replace_window(mut base: SessionData, fresh: SessionData, label: &str) -> SessionData {
    let new = fresh.windows.into_iter().find(|w| w.window_label == label);
    match (
        base.windows.iter().position(|w| w.window_label == label),
        new,
    ) {
        (Some(i), Some(window)) => base.windows[i] = window,
        (Some(i), None) => drop(base.windows.remove(i)),
        (None, Some(window)) => base.windows.push(window),
        (None, None) => {}
    }
    base.timestamp = fresh.timestamp;
    base
}

pub fn snapshot_prior(session: &Path, backup: &Path) -> Result<Prior, String> {
    let read = |path: &Path| match std::fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Failed to read prior session file: {e}")),
    };
    Ok(Prior {
        session: read(session)?,
        backup: read(backup)?,
    })
}

pub fn restore_prior(session: &Path, backup: &Path, prior: &Prior) -> Result<(), String> {
    put_back(session, prior.session.as_deref())?;
    put_back(backup, prior.backup.as_deref())
}

fn put_back(path: &Path, bytes: Option<&[u8]>) -> Result<(), String> {
    let Some(bytes) = bytes else {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("Failed to remove: {e}"))
            }
            _ => Ok(()),
        };
    };
    let dir = path.parent().ok_or("Session path has no parent")?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(bytes)
        .and_then(|()| tmp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    tmp.persist(path).map(drop).map_err(|e| e.to_string())
}

static BARRIER: LazyLock<Mutex<Barrier>> = LazyLock::new(Mutex::default);
static APP: Mutex<Option<AppHandle>> = Mutex::new(None);

/// The barrier of the quit in progress (crate-visible so quit.rs's tests can
/// observe what `cancel_quit` does to it).
pub(crate) fn barrier() -> MutexGuard<'static, Barrier> {
    BARRIER.lock().unwrap_or_else(|p| p.into_inner())
}

/// A quit started (or was retried) for `targets`: open the barrier.
pub fn begin(app: &AppHandle, targets: &HashSet<String>) {
    *APP.lock().unwrap_or_else(|p| p.into_inner()) = Some(app.clone());
    let steps = barrier().begin(targets);
    run(app, steps);
}

/// Invoked by a quitting window once its documents are resolved.
/// Derives the window label from Tauri so one window cannot forge another's decisions.
#[tauri::command]
pub async fn quit_window_resolved(
    app: AppHandle,
    webview: tauri::WebviewWindow,
    discarded_tab_ids: Vec<String>,
    settled: Vec<SettledTab>,
) -> Result<(), CommandError> {
    let label = webview.label().to_string();
    let resolution = Resolution {
        discarded_tab_ids,
        settled,
    };
    let steps = barrier().ready(&label, resolution);
    run(&app, steps);
    Ok(())
}

/// A target window was destroyed: it no longer holds the barrier.
pub fn on_target_gone(app: &AppHandle, label: &str) {
    let steps = barrier().target_gone(label);
    run(app, steps);
}

/// The quit was cancelled: keep waiting windows open, undo this attempt's write.
pub fn cancel() {
    let (cancelled_gen, steps, prior) = barrier().cancel();
    // Unit tests (`quit.test.rs`, `quit_broadcast.test.rs`) call `cancel_quit()`
    // with `APP` unset; keeping `APP`/`run`/`capture_session` reachable from
    // `#[test]` on Windows pulls unmanifested `tauri` runtime imports into
    // `vmark_lib-*.exe` and fails loader startup with `0xc0000139` (see Cargo.toml).
    #[cfg(not(all(test, target_os = "windows")))]
    cancel_side_effects(cancelled_gen, steps, prior);
    #[cfg(all(test, target_os = "windows"))]
    let _ = (cancelled_gen, steps, prior);
}

#[cfg(not(all(test, target_os = "windows")))]
fn cancel_side_effects(cancelled_gen: u64, steps: Vec<Step>, prior: Option<Prior>) {
    let Some(app) = APP.lock().unwrap_or_else(|p| p.into_inner()).clone() else {
        return;
    };
    run(&app, steps);
    if prior.is_none() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let _guard = hot_exit(&app).capture_lock().await;
        // Re-check ownership under capture_lock so a rapid re-quit is never clobbered.
        let Some(prior) = barrier().take_pending_restore(cancelled_gen) else {
            return;
        };
        let (Ok(session), Ok(backup)) = (get_session_path(&app), get_backup_session_path(&app))
        else {
            return;
        };
        let restored =
            tauri::async_runtime::spawn_blocking(move || restore_prior(&session, &backup, &prior));
        match restored.await.map_err(|e| e.to_string()).and_then(|r| r) {
            Ok(()) => super::dedup::reset(),
            Err(e) => log::error!("[quit] could not undo the cancelled quit's session write: {e}"),
        }
    });
}

fn run(app: &AppHandle, steps: Vec<Step>) {
    for step in steps {
        match step {
            Step::Answer { label, proceed } => {
                if let Err(e) = app.emit(
                    EVENT_CAPTURE_FINISHED,
                    Finished {
                        label: &label,
                        proceed,
                    },
                ) {
                    log::error!("[quit] could not answer {label:?} at the capture barrier: {e}");
                }
            }
            Step::Capture(job) => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = capture_and_write(&app, &job).await {
                        log::error!("[quit] session capture failed; quitting without it: {e}");
                    }
                    let steps = barrier().finish(job.generation, &job.release);
                    run(&app, steps);
                });
            }
        }
    }
}

async fn capture_and_write(app: &AppHandle, job: &CaptureJob) -> Result<(), String> {
    let fresh = capture_session(app).await?.session;
    let _guard = hot_exit(app).capture_lock().await;
    let Some(inputs) = barrier().capture_inputs(job.generation) else {
        return Ok(());
    };
    if inputs.first_write && !barrier().adopt_pending_prior(job.generation) {
        let (session, backup) = (get_session_path(app)?, get_backup_session_path(app)?);
        let prior = tauri::async_runtime::spawn_blocking(move || snapshot_prior(&session, &backup))
            .await
            .map_err(|e| e.to_string())??;
        if !barrier().set_prior(job.generation, prior) {
            return Ok(());
        }
    }
    let mut session = match &job.replace {
        None => fresh,
        Some(label) => {
            let empty = || SessionData {
                windows: Vec::new(),
                ..fresh.clone()
            };
            replace_window(inputs.base.unwrap_or_else(empty), fresh, label)
        }
    };
    sanitize_session(&mut session, &inputs.resolutions);
    write_session_atomic(app, &session).await?;
    barrier().record_write(job.generation, session);
    Ok(())
}

#[cfg(test)]
#[path = "quit_capture.test.rs"]
mod tests;
