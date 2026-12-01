//! Tests for `fs_scope.rs` — runtime fs + asset scope extension.
//!
//! Moved out of `files/open.test.rs` with the code they cover, when
//! `files/open.rs` crossed the 300-line limit.

// -- allow_fs_read runtime scope extension (mock Tauri app) --------------
//
// Covers the wiring that the CLI, Finder, and `open_*_in_new_window`
// entry points all rely on: calling `allow_fs_read(app, path)` must
// mutate the fs plugin's scope so `readTextFile(path)` in the webview
// later succeeds. Without this, the bug reported in #676 recurs
// silently — validators pass, but the webview read is still denied.

// tauri::test::MockRuntime crashes the test binary at startup on
// windows-latest (STATUS_ENTRYPOINT_NOT_FOUND). The `test` feature of
// tauri is not enabled on Windows (see Cargo.toml target-specific
// dev-dependency), and these tests are cfg-gated to match. macOS/Linux
// still exercise the scope-extension wiring end-to-end.
#[cfg(not(target_os = "windows"))]
use super::allow_fs_read;
#[cfg(not(target_os = "windows"))]
use tauri::Manager;
#[cfg(not(target_os = "windows"))]
use tauri_plugin_fs::FsExt;

#[cfg(not(target_os = "windows"))]
fn mock_app_with_fs() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .plugin(tauri_plugin_fs::init())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("build mock app with fs plugin")
}

#[cfg(not(target_os = "windows"))]
#[test]
fn allow_fs_read_extends_scope_so_read_is_permitted() {
    let dir = tempfile::tempdir().expect("tempdir");
    let file = dir.path().join("note.md");
    std::fs::write(&file, b"# hi").expect("write");

    let app = mock_app_with_fs();
    // Sanity: a fresh mock scope does NOT already allow this arbitrary
    // path. If this flips, the rest of the test is meaningless.
    assert!(
        !app.fs_scope().is_allowed(&file),
        "mock fs scope should reject unknown path before extension"
    );

    // The ASSET scope is the other half of the grant, and nothing asserted it:
    // deleting `allow_fs_read`'s asset_protocol_scope() call passed every test
    // in this file while inline images and the media viewer stopped resolving,
    // because `convertFileSrc`/asset:// is scoped separately from the fs plugin.
    assert!(
        !app.asset_protocol_scope().is_allowed(&file),
        "mock asset scope should reject unknown path before extension"
    );

    allow_fs_read(app.handle(), file.to_str().unwrap());

    assert!(
        app.fs_scope().is_allowed(&file),
        "allow_fs_read should extend scope so the webview can read the path"
    );
    assert!(
        app.asset_protocol_scope().is_allowed(&file),
        "allow_fs_read must also extend the asset scope, or asset:// media 404s"
    );
}

#[cfg(not(target_os = "windows"))]
#[test]
fn allow_fs_read_is_idempotent() {
    // Calling twice must not panic, error, or double-allow in a way
    // that breaks subsequent reads. The Finder cold-start path does
    // this when a file arrives via both the pending queue and a later
    // hot event.
    let dir = tempfile::tempdir().expect("tempdir");
    let file = dir.path().join("note.md");
    std::fs::write(&file, b"# hi").expect("write");

    let app = mock_app_with_fs();
    allow_fs_read(app.handle(), file.to_str().unwrap());
    allow_fs_read(app.handle(), file.to_str().unwrap());

    assert!(app.fs_scope().is_allowed(&file));
}

#[cfg(not(target_os = "windows"))]
#[test]
fn allow_fs_read_does_not_grant_unrelated_paths() {
    // Extending scope for one file must not leak into neighbors.
    let dir = tempfile::tempdir().expect("tempdir");
    let allowed = dir.path().join("keep.md");
    let other = dir.path().join("other.md");
    std::fs::write(&allowed, b"# hi").expect("write allowed");
    std::fs::write(&other, b"# hi").expect("write other");

    let app = mock_app_with_fs();
    allow_fs_read(app.handle(), allowed.to_str().unwrap());

    assert!(app.fs_scope().is_allowed(&allowed));
    assert!(
        !app.fs_scope().is_allowed(&other),
        "scope extension must be per-file, not per-directory"
    );
}

/// #250 — the half of the scope's behaviour the window-creation commands rely
/// on: `Scope::is_allowed` resolves the symlink and canonicalizes the
/// REQUESTED path before matching it against the granted patterns
/// (`tauri/src/scope/fs.rs`, `try_resolve_symlink_and_canonicalize`), so a
/// link re-pointed AFTER a grant resolves to a path no pattern names.
///
/// That is why the raw name can still go in the window URL. It is NOT why the
/// grant is safe: `push_pattern` also inserts the pattern's canonical form
/// resolved at GRANT time, so granting a raw link name would grant whatever it
/// pointed at just then. `window_manager/commands.rs` therefore grants the
/// canonical path validation judged, and `commands.test.rs` drives the swap in
/// the window between the two. This test pins only the request-side property,
/// against the real scope.
#[cfg(all(unix, not(target_os = "windows")))]
#[test]
fn a_symlink_swapped_after_the_grant_is_refused_because_the_request_is_canonicalized() {
    let inside = tempfile::tempdir().expect("inside");
    let outside = tempfile::tempdir().expect("outside");
    let target = inside.path().join("note.md");
    std::fs::write(&target, b"# mine").expect("write");
    let secret = outside.path().join("secret.md");
    std::fs::write(&secret, b"# theirs").expect("write");
    let link = inside.path().join("link.md");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let app = mock_app_with_fs();
    // Granted while the link points at `note.md` — the raw path, as the
    // commands do.
    allow_fs_read(app.handle(), link.to_str().unwrap());
    assert!(
        app.fs_scope().is_allowed(&link),
        "the link as validated is readable"
    );

    // The swap: same raw path, different target.
    std::fs::remove_file(&link).expect("unlink");
    std::os::unix::fs::symlink(&secret, &link).expect("re-link");

    assert!(
        !app.fs_scope().is_allowed(&link),
        "the request resolves to secret.md, which no granted pattern names"
    );
    assert!(
        !app.fs_scope().is_allowed(&secret),
        "and the target itself was never granted"
    );
}

/// #481 — `grant_fs_read` answers "is this readable now?", so a window is not
/// opened on a file whose every read the webview will be refused.
///
/// `allow_fs_read` logs a failed grant and returns, which is right for the
/// Finder/CLI callers and wrong for `open_*_in_new_window`. The verdict is
/// `is_allowed`, not the grant's own `Result` — a path the static scope
/// already covers is readable whether or not the extra pattern took.
#[cfg(not(target_os = "windows"))]
#[test]
fn grant_fs_read_is_ok_exactly_when_the_path_is_readable_afterwards() {
    let dir = tempfile::tempdir().expect("tempdir");
    let file = dir.path().join("note.md");
    let other = dir.path().join("other.md");
    std::fs::write(&file, b"# hi").expect("write");
    std::fs::write(&other, b"# hi").expect("write");

    let app = mock_app_with_fs();
    super::grant_fs_read(app.handle(), file.to_str().unwrap()).expect("an ordinary path grants");
    assert!(app.fs_scope().is_allowed(&file));
    // The predicate it reports on is a real discriminator, not a constant:
    // a path nothing granted is still refused.
    assert!(!app.fs_scope().is_allowed(&other));
}

/// A filename holding glob metacharacters is NOT the failure this guards.
///
/// It was the obvious candidate — `Scope::allow_file` compiles its argument as
/// a glob — and it is refuted: Tauri escapes the path first, so the grant takes
/// and the file opens. Pinned so the guard above is not read as covering a case
/// it does not, and so a future Tauri that stopped escaping is caught here
/// rather than in a bug report.
#[cfg(not(target_os = "windows"))]
#[test]
fn a_filename_with_glob_metacharacters_still_grants() {
    let dir = tempfile::tempdir().expect("tempdir");
    let file = dir.path().join("draft[1]*.md");
    std::fs::write(&file, b"# hi").expect("write");

    let app = mock_app_with_fs();
    super::grant_fs_read(app.handle(), file.to_str().unwrap()).expect("escaped, so it grants");
    assert!(app.fs_scope().is_allowed(&file));
}

// -- confirm_grant_target: a grant resolves its name again (#250) ------------
//
// Tauri's `allow_*` resolve the given name a second time and also allow
// whatever it resolves to then, so every caller that judged a target first
// confirms afterwards that the name still resolves there. Pure: the second
// resolution is injected. Nothing is revoked (see the function's docs).

#[test]
fn a_grant_whose_name_still_resolves_to_the_judged_target_is_confirmed() {
    let result = super::confirm_grant_target(&"/work/proj", || Ok("/work/proj"));
    assert_eq!(result, Ok(()));
}

#[test]
fn a_name_that_moved_during_the_grant_is_a_failed_grant() {
    let err = super::confirm_grant_target(&"/work/proj", || Ok("/etc"))
        .expect_err("the grant covered a target nobody judged");
    assert!(err.contains("/etc"), "{err}");
}

#[test]
fn a_name_that_no_longer_resolves_is_a_failed_grant() {
    let result = super::confirm_grant_target(&"/work/proj", || Err("gone".to_owned()));
    assert_eq!(result, Err("gone".to_owned()));
}

/// `workspaceAccess.ts` tells "outside the scope" from every other failure of
/// an `exists()` probe by the fs plugin's message, the only signal the plugin
/// gives (its error serializes as a bare string). Pinned here so a plugin bump
/// that rewords it fails a test instead of turning every out-of-scope folder
/// into an unverifiable one.
#[test]
fn the_fs_plugin_still_reports_a_scope_refusal_as_forbidden_path() {
    let err = tauri_plugin_fs::Error::PathForbidden(std::path::PathBuf::from("/opt/x"));
    assert!(err.to_string().starts_with("forbidden path: "), "{err}");
}

// -- denied_location: the protected-location list ------------------------------
//
// Pure: synthetic paths, nothing touches the disk. The list itself is the
// shared `src/plugins/shared/mediaSecurityDeniedLocations.json`, which the
// frontend's media gate reads too.

mod denied_locations {
    use super::super::{denied_location, parse_denied_locations, DENIED_LOCATIONS_JSON};
    use std::path::Path;

    #[test]
    fn credential_directories_are_denied_at_any_depth() {
        for p in [
            "/Users/me/.ssh/id_rsa",
            "/home/me/.aws/credentials",
            "/Users/me/.config/gcloud/creds.json",
            "/Users/me/Library/Keychains/login.keychain-db",
            "/Volumes/backup/Users/me/.gnupg/pubring.kbx",
            "/Users/me/.SSH/config",
        ] {
            assert!(denied_location(Path::new(p)).is_some(), "{p}");
        }
    }

    #[test]
    fn system_roots_are_denied_only_at_the_root() {
        for p in [
            "/etc/passwd",
            "/private/etc/hosts",
            "/System/Library/x.plist",
            "/proc/self/environ",
            "/dev/null",
        ] {
            assert!(denied_location(Path::new(p)).is_some(), "{p}");
        }
        for p in [
            "/Users/me/etc/notes.md",
            "/Users/me/dev/readme.md",
            "/Users/me/System/a.md",
        ] {
            assert_eq!(denied_location(Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn parent_segments_fold_but_never_climb_above_a_drive() {
        // Same folding as the renderer's `deniedMediaLocation`: `..` pops a
        // segment, but `C:/..` is still on C:.
        assert_eq!(
            denied_location(Path::new("/Users/me/docs/../.ssh/k.png")).as_deref(),
            Some(".ssh")
        );
        assert_eq!(
            denied_location(Path::new("/tmp/../etc/passwd")).as_deref(),
            Some("/etc")
        );
        assert_eq!(denied_location(Path::new("/etc/../Users/me/a.png")), None);
        assert_eq!(
            denied_location(Path::new("C:/../Windows/x.png")).as_deref(),
            Some("C:/Windows")
        );
    }

    #[test]
    fn ordinary_and_lookalike_paths_are_not_denied() {
        for p in [
            "/Users/me/notes/a.md",
            "/Users/me/.sshkeys/a.md",
            "/Users/me/ssh/a.md",
            "/Users/me/Library/Mobile Documents/a.md",
            "/Users/me/.config/other/a.md",
            "/etcetera/a.md",
            "/",
        ] {
            assert_eq!(denied_location(Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn the_match_names_the_entry_that_denied_it() {
        assert_eq!(
            denied_location(Path::new("/Users/me/.config/gcloud/x")).as_deref(),
            Some(".config/gcloud")
        );
        assert_eq!(
            denied_location(Path::new("/etc/x")).as_deref(),
            Some("/etc")
        );
    }

    #[test]
    fn the_embedded_list_parses_and_holds_the_core_entries() {
        let parsed = parse_denied_locations(DENIED_LOCATIONS_JSON).expect("embedded file parses");
        for entry in [".ssh", ".gnupg", ".aws", "Library/Keychains"] {
            assert!(
                parsed.credential_dirs.iter().any(|d| d.spec == entry),
                "{entry}"
            );
        }
        for entry in ["/etc", "/private/etc", "C:/Windows"] {
            assert!(
                parsed.system_roots.iter().any(|d| d.spec == entry),
                "{entry}"
            );
        }
    }

    #[test]
    fn a_malformed_list_is_refused_by_name() {
        for (json, why) in [
            ("not json", "JSON"),
            ("[]", "object"),
            (r#"{"credentialDirs":[".ssh"]}"#, "\"systemRoots\""),
            (
                r#"{"credentialDirs":[".ssh"],"systemRoots":["/etc"],"x":[]}"#,
                "\"x\"",
            ),
            (r#"{"credentialDirs":[],"systemRoots":["/etc"]}"#, "empty"),
            (
                r#"{"credentialDirs":["/abs"],"systemRoots":["/etc"]}"#,
                "/abs",
            ),
            (
                r#"{"credentialDirs":[".ssh"],"systemRoots":["etc"]}"#,
                "etc",
            ),
            (
                r#"{"credentialDirs":["a/../b"],"systemRoots":["/etc"]}"#,
                "a/../b",
            ),
            (
                r#"{"credentialDirs":[".ssh",".ssh"],"systemRoots":["/etc"]}"#,
                "twice",
            ),
            (r#"{"credentialDirs":[1],"systemRoots":["/etc"]}"#, "1"),
        ] {
            let err = parse_denied_locations(json)
                .err()
                .unwrap_or_else(|| panic!("{json} parsed"));
            assert!(err.contains(why), "{json}: expected {why:?} in {err:?}");
        }
    }
}
