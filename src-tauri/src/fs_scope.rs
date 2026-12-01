//! Runtime extension of the fs + asset-protocol scopes.
//!
//! The STATIC capability scope (`capabilities/default.json`, plus C:–F: in
//! `windows.json`) covers `$HOME/**`, `/Volumes/**`, `/mnt/**` and `/media/**`,
//! and the asset-protocol scope in `tauri.conf.json` is narrowed to the same
//! roots (WI-LX1.2). Anything the user opens from outside them — a file from
//! Finder or the CLI, a workspace on another drive — is granted here at runtime.
//!
//! Four properties of these grants drive every caller:
//!   - they are IN-MEMORY and do not survive a restart, so a path must be
//!     re-granted on every launch that opens it, not once when it is first
//!     picked;
//!   - `allow_file` grants exactly one path, while `allow_directory(p, r)`
//!     pushes `p/*` when `r` is false and `p/**` when true — so a workspace
//!     needs the recursive form or its subdirectories stay out of scope;
//!   - a runtime fs grant is NOT read-only: the fs plugin accepts a
//!     runtime-granted path for every command the capability permits (write,
//!     rename, remove). The recursive workspace grant therefore lives in
//!     `workspace/grants/scope.rs`, private to the module that decides a root
//!     was chosen, never here;
//!   - Tauri resolves a granted name AGAIN while granting, and also allows
//!     whatever it resolves to then (`confirm_grant_target`).
//!
//! It also owns the protected-location list (`denied_location`): credential
//! stores and system trees that no runtime grant, document window or media
//! grant is minted on. Shared with the frontend's media gate.
//!
//! Split out of `files/open.rs` when that file crossed the 300-line limit:
//! granting scope is a separate concern from queueing Finder/CLI opens.
//!
//! @coordinates-with files/open.rs — queues the opens these grants make readable
//! @coordinates-with workspace/grants/scope.rs — the recursive workspace grant
//! @coordinates-with asset_access.rs — the media grant, confirmed the same way

use tauri::Manager;

/// Runtime-extend the fs + asset scopes for a path the user asked to open.
/// Files from Finder / CLI / "open in new window" can live anywhere
/// (`/private/tmp`, `/etc`), so `readTextFile` rejects them until extended
/// here. The asset-protocol scope is limited to the same static roots, so it
/// needs the same per-file grant for `convertFileSrc`/asset:// to serve the
/// file (inline images + media viewer). Best-effort: failures logged, not
/// propagated.
pub(crate) fn allow_fs_read<R: tauri::Runtime, P: AsRef<std::path::Path>>(
    app: &tauri::AppHandle<R>,
    path: P,
) {
    use tauri_plugin_fs::FsExt;
    let path = path.as_ref();
    if let Err(e) = app.fs_scope().allow_file(path) {
        log::warn!("[fs-scope] Failed to allow file {:?}: {}", path, e);
    }
    if let Err(e) = app.asset_protocol_scope().allow_file(path) {
        log::warn!("[asset-scope] Failed to allow file {:?}: {}", path, e);
    }
}

/// [`allow_fs_read`], reporting whether `path` ended up READABLE.
///
/// `allow_fs_read` is best-effort by design — it logs a failed grant and
/// returns — which is right for the Finder/CLI callers, where the static scope
/// often covers the file anyway and refusing the open would turn a partial
/// degradation into a hard failure. It is wrong for `open_*_in_new_window`,
/// whose entire job is to make this file readable in the window it is about to
/// build: the command reported success, the window opened, and the webview's
/// first read came back `forbidden path`.
///
/// **This is an ASSERTION, and it is measured as never firing today.** Both
/// `Scope::allow_file` calls return `Result`, but Tauri escapes each granted
/// path before compiling it as a glob, so the obvious failure — a filename
/// holding `[` or `*` — grants fine (`fs_scope.test.rs` pins that). The check
/// stays because the failure it guards is otherwise INVISIBLE: nothing else
/// distinguishes "granted" from "logged and carried on", and the symptom
/// surfaces a window later as an error the user cannot act on.
///
/// The verdict is the RUNTIME scope's `is_allowed`, not the grant's own
/// `Result`. That scope starts empty (the fs plugin builds it from
/// `FsScope::default()`) and never sees the capability files, so the check
/// answers exactly "did a runtime pattern take?".
pub(crate) fn grant_fs_read<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &str,
) -> Result<(), String> {
    use tauri_plugin_fs::FsExt;
    allow_fs_read(app, path);
    if app.fs_scope().is_allowed(path) {
        Ok(())
    } else {
        Err(format!(
            "{path} could not be added to the file-read scope, so a window opened on it \
             would be refused every read"
        ))
    }
}

/// Confirm, after a grant, that a name still resolves to the target the caller
/// judged.
///
/// `Scope::allow_file` / `allow_directory` resolve the name they are given
/// AGAIN and also allow whatever it resolves to at that instant: tauri 2.11.5's
/// `push_pattern` (`src/scope/fs.rs:92`) ends by inserting
/// `canonicalize_parent(path)` (`:143`), and `allow_directory` (`:351`) and
/// `allow_file` both go through it. A caller that resolved and judged the
/// target a moment earlier is exposed to a swap in between. This resolves once
/// more after the grant and reports a moved name as a FAILED grant, so the
/// caller records nothing and opens nothing.
///
/// What it deliberately does NOT do is undo the stray grant. Tauri has no call
/// that removes an allow pattern, and the only counter — a forbid pattern —
/// outranks every allow, including ones the user made: a swap aimed at a
/// workspace the user chose, or at a folder containing one, would have that
/// workspace revoked. So the residual is stated, not papered over: after a
/// swap that lands inside one grant call, the target stays readable (and, for
/// the fs scope, writable) until the app restarts. It needs a rename of an
/// EXISTING link into place during that call — no fs-plugin command creates
/// one — and a swap undone before this check runs is invisible to any check
/// made by name.
pub(crate) fn confirm_grant_target<T: PartialEq + std::fmt::Debug>(
    judged: &T,
    resolve_again: impl FnOnce() -> Result<T, String>,
) -> Result<(), String> {
    let now = resolve_again()?;
    if now == *judged {
        return Ok(());
    }
    log::error!("[fs-scope] {judged:?} resolved to {now:?} while it was being granted");
    Err(format!(
        "{judged:?} resolved to {now:?} while it was being granted"
    ))
}

// -- Protected locations -------------------------------------------------------

/// Locations no runtime grant, window or media preview may be minted ON: OS
/// credential stores anywhere on a path, and system trees at the root. The SAME
/// file the frontend's media gate reads (`plugins/shared/mediaSecurity.ts`),
/// embedded at compile time, so the two sides cannot drift.
///
/// Defense in depth, not the boundary. The static capability and asset scope
/// already reach all of `$HOME` (with `requireLiteralLeadingDot: false`), so
/// `~/.ssh` is readable by the webview without any grant. What this stops is a
/// webview-invoked command adding a credential or system path that is OUTSIDE
/// the static roots, or minting a document window or media grant on one.
pub(crate) const DENIED_LOCATIONS_JSON: &str =
    include_str!("../../src/plugins/shared/mediaSecurityDeniedLocations.json");

/// One list entry: its spelling in the file, and its lowercased segments.
#[derive(Debug)]
pub(crate) struct DeniedEntry {
    pub(crate) spec: String,
    segments: Vec<String>,
}

/// `credentialDirs` match as a run of segments at any depth; `systemRoots`
/// match only as the leading segments of an absolute path.
#[derive(Debug)]
pub(crate) struct DeniedLocations {
    pub(crate) credential_dirs: Vec<DeniedEntry>,
    pub(crate) system_roots: Vec<DeniedEntry>,
}

const DENIED_KINDS: [&str; 2] = ["credentialDirs", "systemRoots"];

/// Parse and validate the list, refusing by name anything but exactly the two
/// non-empty lists of distinct entries: credential dirs relative, system roots
/// absolute (`/x` or `C:/x`), no `.`/`..` segments. `mediaSecurity.test.ts`
/// holds the file to the same rules.
pub(crate) fn parse_denied_locations(json: &str) -> Result<DeniedLocations, String> {
    const FILE: &str = "mediaSecurityDeniedLocations.json";
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("{FILE} is not JSON: {e}"))?;
    let object = value.as_object().ok_or(format!(
        "{FILE} must be an object of credentialDirs/systemRoots"
    ))?;
    if let Some(extra) = object.keys().find(|k| !DENIED_KINDS.contains(&k.as_str())) {
        return Err(format!("{FILE}: unknown kind {extra:?}"));
    }
    let mut lists = DENIED_KINDS.iter().map(|kind| {
        let list = object
            .get(*kind)
            .and_then(|v| v.as_array())
            .ok_or_else(|| format!("{FILE}: {kind:?} must be a list"))?;
        if list.is_empty() {
            return Err(format!("{FILE}: {kind:?} is empty"));
        }
        let mut entries: Vec<DeniedEntry> = Vec::with_capacity(list.len());
        for item in list {
            let spec = item
                .as_str()
                .ok_or_else(|| format!("{FILE}: {kind:?} holds {item}, not a string"))?;
            let entry = denied_entry(spec, *kind == "systemRoots")
                .ok_or_else(|| format!("{FILE}: {kind:?} holds a malformed entry {spec:?}"))?;
            if entries.iter().any(|e| e.segments == entry.segments) {
                return Err(format!("{FILE}: {spec:?} is named twice"));
            }
            entries.push(entry);
        }
        Ok(entries)
    });
    let credential_dirs = lists.next().expect("two kinds")?;
    let system_roots = lists.next().expect("two kinds")?;
    Ok(DeniedLocations {
        credential_dirs,
        system_roots,
    })
}

/// `spec` → its entry, or `None` when it is not a well-formed entry of its kind.
fn denied_entry(spec: &str, absolute: bool) -> Option<DeniedEntry> {
    let drive = spec.len() >= 3 && spec.as_bytes()[0].is_ascii_alphabetic() && &spec[1..3] == ":/";
    if absolute != (spec.starts_with('/') || drive) || spec.contains('\\') {
        return None;
    }
    let segments: Vec<String> = spec
        .split('/')
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    let well_formed = !segments.is_empty()
        && segments.iter().all(|s| s != "." && s != "..")
        && (absolute || !segments[0].ends_with(':'));
    well_formed.then(|| DeniedEntry {
        spec: spec.to_string(),
        segments,
    })
}

/// `path` → lowercased segments: a drive prefix becomes `c:`, the root is
/// dropped, `..` pops (never above a drive). Callers pass canonical paths, which carry neither `.`
/// nor `..`; folding them anyway keeps a raw path from slipping a match.
fn path_segments(path: &std::path::Path) -> Vec<String> {
    use std::path::{Component, Prefix};
    let mut out: Vec<String> = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(p) => out.push(match p.kind() {
                Prefix::Disk(l) | Prefix::VerbatimDisk(l) => {
                    format!("{}:", (l as char).to_ascii_lowercase())
                }
                _ => p.as_os_str().to_string_lossy().to_ascii_lowercase(),
            }),
            Component::RootDir | Component::CurDir => {}
            // Never climb above a drive: `C:/..` is still on C:.
            Component::ParentDir => {
                if out.last().is_some_and(|s| !is_drive(s)) {
                    out.pop();
                }
            }
            Component::Normal(s) => out.push(s.to_string_lossy().to_ascii_lowercase()),
        }
    }
    out
}

/// `c:` — a drive segment as `path_segments` spells it.
fn is_drive(segment: &str) -> bool {
    let b = segment.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

/// The list entry that protects `path`, if any (ASCII case-insensitive, so
/// `.SSH` on a case-insensitive volume is `.ssh`). Judges the path as given:
/// pass the CANONICAL target, or a link resolves past the check.
pub(crate) fn denied_location(path: &std::path::Path) -> Option<String> {
    static PARSED: std::sync::LazyLock<DeniedLocations> = std::sync::LazyLock::new(|| {
        // Compiled in, and parsed by `the_embedded_list_parses_and_holds_the_core_entries`.
        parse_denied_locations(DENIED_LOCATIONS_JSON)
            .expect("the embedded mediaSecurityDeniedLocations.json is valid")
    });
    let segments = path_segments(path);
    let root = PARSED
        .system_roots
        .iter()
        .find(|e| segments.starts_with(&e.segments));
    let credential = || {
        PARSED.credential_dirs.iter().find(|e| {
            segments
                .windows(e.segments.len())
                .any(|w| w == e.segments.as_slice())
        })
    };
    root.or_else(credential).map(|e| e.spec.clone())
}

#[cfg(test)]
#[path = "fs_scope.test.rs"]
mod tests;
