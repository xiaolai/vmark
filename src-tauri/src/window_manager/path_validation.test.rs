//! Tests for `path_validation.rs` (included via `#[path]`; split from the
//! former single window_manager test file).

use super::*;

/// An absolute path that does not exist, spelled for the platform the test is
/// running on.
///
/// `/definitely/...` is absolute on Unix and NOT absolute on Windows, where a
/// rooted path still needs a drive prefix. So on Windows `require_absolute`
/// refused these fixtures FIRST and the missing-path tests below pinned the
/// wrong refusal — "is not absolute" instead of "invalid path" — while still
/// looking like they covered the branch they are named for.
///
/// `cfg!` rather than `#[cfg]` deliberately: both arms are compiled on every
/// target, so a Windows cross-compile checks the Windows arm too.
fn missing_absolute(leaf: &str) -> String {
    if cfg!(windows) {
        format!(r"C:\definitely\does\not\exist\{leaf}")
    } else {
        format!("/definitely/does/not/exist/{leaf}")
    }
}

// -- validate_openable_path -----------------------------------------------

#[test]
fn validate_accepts_existing_markdown_file() {
    let dir = tempfile::tempdir().expect("create tempdir");
    let file = dir.path().join("note.md");
    std::fs::write(&file, b"# hi").expect("write");
    let result = validate_openable_path(file.to_str().unwrap());
    assert!(result.is_ok(), "got {:?}", result);
}

#[test]
fn validate_rejects_missing_path() {
    let missing = missing_absolute("exist-vmark-test.md");
    let err = validate_openable_path(&missing).unwrap_err();
    assert!(err.contains("invalid path"), "got: {err}");
}

/// The cwd guard (audit #491/#493), pinned on its own.
///
/// Nothing asserted it anywhere: `require_absolute` shipped with no test, and
/// the only thing exercising it was the Windows accident above — a guard whose
/// sole coverage is another test hitting it by mistake is not covered. A
/// relative name is relative on every platform, so this runs everywhere.
#[test]
fn validate_rejects_a_relative_path() {
    let err = validate_openable_path("relative/note.md").unwrap_err();
    assert!(err.contains("is not absolute"), "got: {err}");
}

#[test]
fn validate_rejects_directory() {
    let dir = tempfile::tempdir().expect("create tempdir");
    // Directory with a registered-extension-looking name — extension
    // alone must not be enough to pass validation.
    let md_dir = dir.path().join("looks-like-note.md");
    std::fs::create_dir(&md_dir).expect("mkdir");
    let err = validate_openable_path(md_dir.to_str().unwrap()).unwrap_err();
    assert!(err.contains("not an openable VMark file"), "got: {err}");
}

#[test]
fn validate_rejects_unregistered_file_extension() {
    // WI-1B.5: .zip is not in SUPPORTED_EXTENSIONS, so it must be
    // rejected even though the path exists. .txt is now accepted
    // (it's a registered Phase 1A format), so the test pivots to
    // an unambiguously unregistered extension.
    let dir = tempfile::tempdir().expect("create tempdir");
    let file = dir.path().join("archive.zip");
    std::fs::write(&file, b"PK\x03\x04").expect("write");
    let err = validate_openable_path(file.to_str().unwrap()).unwrap_err();
    assert!(err.contains("not an openable VMark file"), "got: {err}");
}

#[test]
fn validate_accepts_phase1a_extensions() {
    let dir = tempfile::tempdir().expect("create tempdir");
    for ext in ["md", "txt", "json", "yaml", "toml", "html", "ts"] {
        let file = dir.path().join(format!("file.{ext}"));
        std::fs::write(&file, b"data").expect("write");
        assert!(
            validate_openable_path(file.to_str().unwrap()).is_ok(),
            "Phase 1A extension .{ext} should pass validate_openable_path",
        );
    }
}

#[cfg(unix)]
#[test]
fn validate_rejects_supported_symlink_to_unregistered() {
    // Canonicalization catches a crafted symlink: the link name ends
    // in .md but it points at an unregistered target (.zip). This is
    // the concrete security reason validate_openable_path canonicalizes
    // before checking the extension. Phase 1B widens the registered
    // set, but the canonicalize-then-check ordering still rejects
    // any symlink whose target is unregistered.
    let dir = tempfile::tempdir().expect("create tempdir");
    let target = dir.path().join("real.zip");
    std::fs::write(&target, b"PK\x03\x04").expect("write target");
    let link = dir.path().join("looks-markdown.md");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");
    let err = validate_openable_path(link.to_str().unwrap()).unwrap_err();
    assert!(err.contains("not an openable VMark file"), "got: {err}");
}

// -- validate_workspace_root ----------------------------------------------

#[test]
fn validate_workspace_root_accepts_existing_directory() {
    let dir = tempfile::tempdir().expect("create tempdir");
    assert!(validate_workspace_root(dir.path().to_str().unwrap()).is_ok());
}

#[test]
fn validate_workspace_root_rejects_missing_path() {
    let missing = missing_absolute("here-vmark-ws");
    let err = validate_workspace_root(&missing).unwrap_err();
    assert!(err.contains("invalid workspace root"), "got: {err}");
}

/// The workspace half of the cwd guard — see `validate_rejects_a_relative_path`.
#[test]
fn validate_workspace_root_rejects_a_relative_path() {
    let err = validate_workspace_root("relative-vmark-ws").unwrap_err();
    assert!(err.contains("is not absolute"), "got: {err}");
}

#[test]
fn validate_workspace_root_rejects_regular_file() {
    // A trusted workspace-context window must never be scoped to a file.
    let dir = tempfile::tempdir().expect("create tempdir");
    let file = dir.path().join("note.md");
    std::fs::write(&file, b"hi").expect("write");
    let err = validate_workspace_root(file.to_str().unwrap()).unwrap_err();
    assert!(err.contains("is not a directory"), "got: {err}");
}

// -- #250: what each validator RETURNS is the value that flows on ------------

#[cfg(unix)]
#[test]
fn validate_returns_the_canonical_target_of_a_link_not_the_link() {
    let dir = tempfile::tempdir().expect("create tempdir");
    let target = dir.path().join("note.md");
    std::fs::write(&target, b"# hi").expect("write");
    let link = dir.path().join("today.md");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let judged = validate_openable_path(link.to_str().unwrap()).expect("a link to markdown");

    assert_eq!(
        judged,
        target.canonicalize().expect("canonical").to_str().unwrap()
    );
}

#[cfg(unix)]
#[test]
fn validate_workspace_root_returns_the_canonical_directory() {
    let dir = tempfile::tempdir().expect("create tempdir");
    let link = dir.path().join("link");
    let real = dir.path().join("real");
    std::fs::create_dir(&real).expect("mkdir");
    std::os::unix::fs::symlink(&real, &link).expect("symlink");

    let judged = validate_workspace_root(link.to_str().unwrap()).expect("a link to a directory");

    assert_eq!(
        judged,
        real.canonicalize().expect("canonical").to_str().unwrap()
    );
}

// -- Protected locations and workspace containment ---------------------------
//
// The static capability already reaches all of `$HOME`, so a refusal here does
// not hide a credential from the webview; what it stops is a runtime grant or
// a window being minted ON one, at the webview's request, for a location no
// document or workspace legitimately lives in (`fs_scope::denied_location`).

/// `<tempdir>/<dir>/<leaf>`, written, for a protected-location fixture.
fn file_under(dir: &str, leaf: &str) -> (tempfile::TempDir, std::path::PathBuf) {
    let root = tempfile::tempdir().expect("tempdir");
    let sub = root.path().join(dir);
    std::fs::create_dir_all(&sub).expect("mkdir");
    let file = sub.join(leaf);
    std::fs::write(&file, b"# hi").expect("write");
    (root, file)
}

#[test]
fn validate_rejects_an_openable_file_inside_a_credential_directory() {
    for dir in [".ssh", ".aws", ".config/gcloud", "Library/Keychains"] {
        let (_root, file) = file_under(dir, "config.md");
        let err = validate_openable_path(file.to_str().unwrap()).unwrap_err();
        assert!(err.contains("protected location"), "{dir}: {err}");
    }
}

#[test]
fn validate_matches_a_credential_directory_case_insensitively() {
    let (_root, file) = file_under(".SSH", "notes.md");
    let err = validate_openable_path(file.to_str().unwrap()).unwrap_err();
    assert!(err.contains("protected location"), "{err}");
}

#[test]
fn validate_still_accepts_a_lookalike_directory_name() {
    for dir in [".sshkeys", "ssh", "my.aws", "Library"] {
        let (_root, file) = file_under(dir, "notes.md");
        assert!(
            validate_openable_path(file.to_str().unwrap()).is_ok(),
            "{dir} is not a protected location"
        );
    }
}

#[cfg(unix)]
#[test]
fn validate_rejects_a_link_whose_target_is_in_a_credential_directory() {
    let (_secret_root, secret) = file_under(".ssh", "config.md");
    let docs = tempfile::tempdir().expect("docs");
    let link = docs.path().join("innocent.md");
    std::os::unix::fs::symlink(&secret, &link).expect("symlink");

    let err = validate_openable_path(link.to_str().unwrap()).unwrap_err();
    assert!(err.contains("protected location"), "{err}");
}

#[cfg(unix)]
#[test]
fn validate_rejects_a_device_node() {
    let err = validate_openable_path("/dev/null").unwrap_err();
    assert!(
        err.contains("protected location") || err.contains("not an openable"),
        "{err}"
    );
}

#[test]
fn validate_workspace_root_rejects_a_credential_directory() {
    let (root, _file) = file_under(".gnupg", "notes.md");
    let gnupg = root.path().join(".gnupg");
    let err = validate_workspace_root(gnupg.to_str().unwrap()).unwrap_err();
    assert!(err.contains("protected location"), "{err}");
}

// -- validate_file_in_workspace ------------------------------------------------

fn canonical_root(dir: &tempfile::TempDir) -> String {
    validate_workspace_root(dir.path().to_str().unwrap()).expect("root")
}

#[test]
fn a_file_directly_or_deeply_inside_the_root_is_contained() {
    let dir = tempfile::tempdir().expect("tempdir");
    std::fs::create_dir_all(dir.path().join("a/b")).expect("mkdir");
    let root = canonical_root(&dir);
    for rel in ["note.md", "a/b/deep.md"] {
        let file = dir.path().join(rel);
        std::fs::write(&file, b"# hi").expect("write");
        validate_file_in_workspace(file.to_str().unwrap(), &root)
            .unwrap_or_else(|e| panic!("{rel}: {e}"));
    }
}

#[test]
fn a_file_outside_the_root_is_refused() {
    let ws = tempfile::tempdir().expect("ws");
    let elsewhere = tempfile::tempdir().expect("elsewhere");
    let file = elsewhere.path().join("note.md");
    std::fs::write(&file, b"# hi").expect("write");

    let err = validate_file_in_workspace(file.to_str().unwrap(), &canonical_root(&ws)).unwrap_err();
    assert!(err.contains("outside the workspace root"), "{err}");
}

#[test]
fn a_dot_dot_escape_from_the_root_is_refused() {
    let parent = tempfile::tempdir().expect("parent");
    let ws = parent.path().join("ws");
    std::fs::create_dir(&ws).expect("mkdir");
    std::fs::write(parent.path().join("secret.md"), b"# x").expect("write");
    let root = validate_workspace_root(ws.to_str().unwrap()).expect("root");
    let escape = ws.join("..").join("secret.md");

    let err = validate_file_in_workspace(escape.to_str().unwrap(), &root).unwrap_err();
    assert!(err.contains("outside the workspace root"), "{err}");
}

/// A sibling whose name merely starts with the root's is not inside it:
/// containment is by path component, not by string prefix.
#[test]
fn a_sibling_sharing_the_roots_name_prefix_is_outside() {
    let parent = tempfile::tempdir().expect("parent");
    let ws = parent.path().join("notes");
    let sibling = parent.path().join("notes-private");
    std::fs::create_dir(&ws).expect("mkdir");
    std::fs::create_dir(&sibling).expect("mkdir");
    let file = sibling.join("x.md");
    std::fs::write(&file, b"# x").expect("write");
    let root = validate_workspace_root(ws.to_str().unwrap()).expect("root");

    let err = validate_file_in_workspace(file.to_str().unwrap(), &root).unwrap_err();
    assert!(err.contains("outside the workspace root"), "{err}");
}

/// Containment is judged on the folder the NAME sits in: a link the user keeps
/// inside their workspace still opens there, wherever its target lives. The
/// target itself is judged by `validate_openable_path`, and no fs-plugin
/// command can create a link, so this admits nothing a webview could arrange.
#[cfg(unix)]
#[test]
fn a_link_kept_inside_the_root_is_contained() {
    let ws = tempfile::tempdir().expect("ws");
    let elsewhere = tempfile::tempdir().expect("elsewhere");
    let target = elsewhere.path().join("shared.md");
    std::fs::write(&target, b"# x").expect("write");
    let link = ws.path().join("shared.md");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    validate_file_in_workspace(link.to_str().unwrap(), &canonical_root(&ws)).expect("contained");
}

#[test]
fn containment_of_a_relative_file_is_refused_before_resolving() {
    let ws = tempfile::tempdir().expect("ws");
    let err = validate_file_in_workspace("note.md", &canonical_root(&ws)).unwrap_err();
    assert!(err.contains("is not absolute"), "{err}");
}
