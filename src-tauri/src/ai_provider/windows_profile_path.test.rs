//! Windows-only proof that `windows_profile_path` reads HKCU\Environment\Path.
//!
//! The probe joins the inherited PATH ahead of the Machine and User registry
//! values inside PowerShell, which the macOS harness cannot run. Seeding goes
//! through `build_command` and the User hive only — never the Machine hive,
//! and never `setx` (it truncates at 1024 characters). The previous value's
//! unexpanded UTF-16LE bytes and its `GetValueKind` are put back by a `Drop`
//! guard, including when an assertion unwinds. The process PATH is not
//! changed, and nothing here prints a PATH.
//!
//! The reply parser is tested on every platform. The hive proof itself runs
//! only on Windows: PowerShell 5.1 on a redirected CI pipe does not deliver
//! `[Console]::OpenStandardOutput()` as line-prefixed records, and `-Command -`
//! is not how 5.1 reads stdin. The helper is a `-File` script, and each marker
//! ends at `;` so a UTF-16 buffer or a CLIXML wrap still parses.
//!
#![cfg_attr(not(target_os = "windows"), allow(dead_code))]

use std::io::Read;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;

/// `RegistryValueKind::String`. A REG_SZ is what the probe must not expand.
const REG_SZ: i32 = 1;
/// `RegistryValueKind::ExpandString`.
const REG_EXPAND_SZ: i32 = 2;
/// Literal segment stored as REG_SZ. `GetEnvironmentVariable` must leave it alone.
const PERCENT_SEGMENT: &str = r"C:\VMarkPathProbe\%NAME%\bin";
const POWERSHELL_TIMEOUT: Duration = Duration::from_secs(20);
const OUTPUT_CAP: usize = 2 * 1024 * 1024;

/// Unexpanded HKCU\Environment\Path, or absence of that value.
struct SavedUserPath {
    value: Option<SavedValue>,
}

struct SavedValue {
    /// Exact registry value name, UTF-16LE (`Path`, `PATH`, …).
    name_utf16: Vec<u8>,
    /// Integer from `GetValueKind` (`String` = 1, `ExpandString` = 2).
    kind: i32,
    /// Unexpanded `GetValue(..., DoNotExpandEnvironmentNames)` text, UTF-16LE.
    value_utf16: Vec<u8>,
}

/// Puts `saved` back on drop. Armed before the write, so a panic while the
/// hive is dirty still restores it.
struct RestoreUserPath {
    saved: SavedUserPath,
    armed: bool,
}

impl RestoreUserPath {
    fn arm(saved: SavedUserPath) -> Self {
        Self { saved, armed: true }
    }

    fn restore_and_verify(&mut self) -> Result<(), String> {
        self.write_back()?;
        let after = read_user_path()?;
        if same_path(&self.saved, &after) {
            self.armed = false;
            Ok(())
        } else {
            Err("restored user Path kind or bytes differ from the pre-test value".into())
        }
    }

    fn write_back(&self) -> Result<(), String> {
        match &self.saved.value {
            None => delete_user_path(),
            Some(saved) => write_user_path(&saved.name_utf16, saved.kind, &saved.value_utf16),
        }
    }
}

impl Drop for RestoreUserPath {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        self.armed = false;
        if let Err(err) = self.write_back() {
            if std::thread::panicking() {
                eprintln!("user Path restore failed while the test was unwinding: {err}");
            } else {
                panic!("user Path restore failed: {err}");
            }
        }
    }
}

#[cfg(target_os = "windows")]
#[test]
fn user_registry_path_is_appended_and_reg_sz_percent_name_is_not_expanded() {
    for body in [READ_BODY, WRITE_BODY, DELETE_BODY] {
        assert!(
            !body.contains("LocalMachine"),
            "helper must not open the machine hive"
        );
        assert!(
            !body.to_ascii_lowercase().contains("setx"),
            "helper must not use setx"
        );
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    let unique_dir = format!(r"C:\VMarkPathProbe\{token}");
    let saved = read_user_path().expect("read HKCU Environment Path");
    let previous = saved
        .value_text()
        .expect("user Path is not Unicode text; refusing to change it");
    let process_path = std::env::var("PATH").unwrap_or_default();
    assert_absent(&process_path, &token, "the process PATH");
    if let Some(text) = &previous {
        assert_absent(text, &token, "the user Path");
        assert_absent(text, PERCENT_SEGMENT, "the user Path");
    }
    assert_absent(&process_path, PERCENT_SEGMENT, "the process PATH");
    let inherited = first_segment(&process_path)
        .expect("process PATH has no segment to compare")
        .to_string();

    let written = compose(previous.as_deref(), &unique_dir);
    let name = saved.name_utf16_or_path();
    let mut guard = RestoreUserPath::arm(saved);
    write_user_path(&name, REG_SZ, &encode_utf16(&written)).expect("write HKCU Environment Path");

    let probed = super::windows_profile_path()
        .unwrap_or_else(|failure| panic!("windows_profile_path failed: {failure:?}"));
    let unique_at =
        segment_index(&probed, &unique_dir).expect("seeded directory was not in the probed PATH");
    let inherited_at =
        segment_index(&probed, &inherited).expect("inherited PATH segment missing from the probe");
    assert!(
        inherited_at < unique_at,
        "inherited PATH must precede the registry fallback"
    );
    assert!(
        segment_index(&probed, PERCENT_SEGMENT).is_some(),
        "REG_SZ %NAME% segment was rewritten"
    );

    guard
        .restore_and_verify()
        .expect("restore HKCU Environment Path");
}

impl SavedUserPath {
    fn value_text(&self) -> Result<Option<String>, String> {
        self.value
            .as_ref()
            .map(|saved| decode_utf16(&saved.value_utf16))
            .transpose()
    }

    fn name_utf16_or_path(&self) -> Vec<u8> {
        self.value
            .as_ref()
            .map(|saved| saved.name_utf16.clone())
            .unwrap_or_else(|| encode_utf16("Path"))
    }
}

fn compose(previous: Option<&str>, unique_dir: &str) -> String {
    let mut out = String::new();
    if let Some(prev) = previous.filter(|prev| !prev.is_empty()) {
        out.push_str(prev);
        if !prev.ends_with(';') {
            out.push(';');
        }
    }
    out.push_str(unique_dir);
    out.push(';');
    out.push_str(PERCENT_SEGMENT);
    out
}

fn first_segment(path: &str) -> Option<&str> {
    path.split(';').find(|segment| !segment.is_empty())
}

fn segment_index(path: &str, wanted: &str) -> Option<usize> {
    path.split(';')
        .filter(|segment| !segment.is_empty())
        .position(|candidate| candidate == wanted)
}

fn assert_absent(haystack: &str, needle: &str, where_: &str) {
    assert!(
        !haystack
            .to_ascii_lowercase()
            .contains(&needle.to_ascii_lowercase()),
        "{needle} is already in {where_}"
    );
}

fn same_path(before: &SavedUserPath, after: &SavedUserPath) -> bool {
    match (&before.value, &after.value) {
        (None, None) => true,
        (Some(before), Some(after)) => {
            before.kind == after.kind
                && before.value_utf16 == after.value_utf16
                && names_match(&before.name_utf16, &after.name_utf16)
        }
        _ => false,
    }
}

fn names_match(before: &[u8], after: &[u8]) -> bool {
    utf16_le_lossy(before).eq_ignore_ascii_case(&utf16_le_lossy(after))
}

fn read_user_path() -> Result<SavedUserPath, String> {
    let stdout = run_powershell(&script(READ_BODY))?;
    parse_read(&stdout)
}

fn write_user_path(name_utf16: &[u8], kind: i32, value_utf16: &[u8]) -> Result<(), String> {
    if kind != REG_SZ && kind != REG_EXPAND_SZ {
        return Err(format!("refusing to write user Path kind {kind}"));
    }
    let name = encode_b64(name_utf16)?;
    let value = encode_b64(value_utf16)?;
    let body = WRITE_BODY
        .replace("@@NAME@@", &name)
        .replace("@@KIND@@", &kind.to_string())
        .replace("@@VALUE@@", &value);
    expect_ok(&run_powershell(&script(&body))?)
}

fn delete_user_path() -> Result<(), String> {
    expect_ok(&run_powershell(&script(DELETE_BODY))?)
}

fn script(body: &str) -> String {
    let mut out = String::with_capacity(PS_HEAD.len() + body.len() + PS_TAIL.len());
    out.push_str(PS_HEAD);
    out.push_str(body);
    out.push_str(PS_TAIL);
    out
}

fn expect_ok(stdout: &str) -> Result<(), String> {
    if let Some(err) = err_token(stdout) {
        return Err(err);
    }
    if stdout.contains("OK;") {
        Ok(())
    } else {
        Err("powershell.exe returned no OK".into())
    }
}

fn parse_read(stdout: &str) -> Result<SavedUserPath, String> {
    if let Some(err) = err_token(stdout) {
        return Err(err);
    }
    if stdout.contains("ABSENT;") {
        return Ok(SavedUserPath { value: None });
    }
    let (Some(name_b64), Some(kind_text), Some(value_b64)) = (
        field(stdout, "NAME"),
        field(stdout, "KIND"),
        field(stdout, "VALUE"),
    ) else {
        return Err("registry read returned an unexpected reply".into());
    };
    let name_utf16 = decode_b64(&name_b64)?;
    let value_utf16 = decode_b64(&value_b64)?;
    let kind = kind_text
        .parse::<i32>()
        .map_err(|_| "registry read returned a bad kind".to_string())?;
    if kind != REG_SZ && kind != REG_EXPAND_SZ {
        return Err(format!(
            "user Path kind {kind} is not a string; refusing to change it"
        ));
    }
    Ok(SavedUserPath {
        value: Some(SavedValue {
            name_utf16,
            kind,
            value_utf16,
        }),
    })
}

/// The text after `KEY:` up to the terminating `;`, with whitespace removed.
/// Whitespace is not part of the token: a redirected host may wrap a long
/// base64 line, and CLIXML may put the marker inside an element.
fn field(text: &str, key: &str) -> Option<String> {
    let marker = format!("{key}:");
    let start = text.find(&marker)? + marker.len();
    let rest = &text[start..];
    let end = rest.find(';')?;
    let token: String = rest[..end].chars().filter(|c| !c.is_whitespace()).collect();
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

fn err_token(stdout: &str) -> Option<String> {
    field(stdout, "ERR").map(|kind| format!("registry helper failed ({kind})"))
}

struct TempScript(std::path::PathBuf);

impl Drop for TempScript {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn run_powershell(script: &str) -> Result<String, String> {
    let path = std::env::temp_dir().join(format!(
        "vmark-path-probe-{}.ps1",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::write(&path, script)
        .map_err(|_| "failed to write the powershell script".to_string())?;
    let _file = TempScript(path.clone());
    let path_arg = path
        .to_str()
        .ok_or_else(|| "powershell script path is not Unicode".to_string())?
        .to_string();
    let mut child = super::build_command(
        "powershell.exe",
        &[
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &path_arg,
        ],
    )
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|_| "failed to spawn powershell.exe".to_string())?;
    let stdout = drain_in_background(child.stdout.take());
    let stderr = drain_in_background(child.stderr.take());
    let status = wait_child(&mut child);
    let _ = stderr.join();
    let bytes = stdout
        .join()
        .map_err(|_| "powershell stdout reader panicked".to_string())?;
    let text = decode_stdout(&bytes);
    match status {
        Ok(()) => Ok(text),
        // Only the helper's own ERR: token — stdout can carry the registry
        // payload, and that must not land in a failure message.
        Err(err) => Err(err_token(&text).unwrap_or(err)),
    }
}

fn drain_in_background(
    pipe: Option<impl Read + Send + 'static>,
) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let Some(mut pipe) = pipe else {
            return Vec::new();
        };
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            match pipe.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    if buf.len().saturating_add(n) > OUTPUT_CAP {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                Err(_) => break,
            }
        }
        buf
    })
}

fn wait_child(child: &mut Child) -> Result<(), String> {
    let deadline = Instant::now() + POWERSHELL_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => return Err(format!("powershell.exe exited with {status}")),
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("powershell.exe timed out".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => return Err("failed to wait for powershell.exe".into()),
        }
    }
}

fn decode_stdout(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    const MARKERS: [&str; 6] = ["NAME:", "KIND:", "VALUE:", "ABSENT;", "OK;", "ERR:"];
    if MARKERS
        .iter()
        .any(|marker| contains_bytes(bytes, marker.as_bytes()))
    {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    let wide = bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(bytes);
    if MARKERS
        .iter()
        .any(|marker| contains_bytes(wide, &encode_utf16(marker)))
    {
        return utf16_le_lossy(wide);
    }
    String::from_utf8_lossy(bytes).into_owned()
}

fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty()
        && haystack
            .windows(needle.len())
            .any(|window| window == needle)
}

fn utf16_le_lossy(bytes: &[u8]) -> String {
    let units = utf16_units(bytes);
    String::from_utf16_lossy(&units)
}

fn encode_utf16(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

fn decode_utf16(bytes: &[u8]) -> Result<String, String> {
    if !bytes.len().is_multiple_of(2) {
        return Err("user Path is not valid UTF-16".into());
    }
    String::from_utf16(&utf16_units(bytes)).map_err(|_| "user Path is not valid Unicode".into())
}

fn utf16_units(bytes: &[u8]) -> Vec<u16> {
    let (chunks, _) = bytes.as_chunks::<2>();
    chunks.iter().copied().map(u16::from_le_bytes).collect()
}

fn encode_b64(bytes: &[u8]) -> Result<String, String> {
    let b64 = STANDARD.encode(bytes);
    if b64
        .bytes()
        .all(|b| matches!(b, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/' | b'='))
    {
        Ok(b64)
    } else {
        Err("refusing to pass a non-base64 payload to powershell".into())
    }
}

fn decode_b64(b64: &str) -> Result<Vec<u8>, String> {
    STANDARD
        .decode(b64.trim())
        .map_err(|_| "registry read returned bad base64".to_string())
}

const PS_HEAD: &str = r#"
$ErrorActionPreference = 'Stop'
$script:code = 0
function Emit([string]$line) { Write-Output $line }
try {
"#;

const PS_TAIL: &str = r#"
} catch {
  Emit ('ERR:' + $_.Exception.GetType().FullName + ';')
  $script:code = 1
}
exit $script:code
"#;

const READ_BODY: &str = r#"
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
    [Microsoft.Win32.RegistryHive]::CurrentUser,
    [Microsoft.Win32.RegistryView]::Default)
  $key = $base.OpenSubKey('Environment', $false)
  $target = $null
  if ($null -ne $key) {
    foreach ($n in @($key.GetValueNames())) {
      if ([string]::Equals($n, 'Path', [System.StringComparison]::OrdinalIgnoreCase)) {
        $target = $n
        break
      }
    }
  }
  if ($null -eq $target) {
    Emit 'ABSENT;'
  } else {
    $kind = [int]$key.GetValueKind($target)
    $opts = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
    $raw = $key.GetValue($target, $null, $opts)
    if ($kind -ne 1 -and $kind -ne 2) {
      Emit 'ERR:unsupported-kind;'
      $script:code = 1
    } elseif ($null -eq $raw -or $raw -isnot [string]) {
      Emit 'ERR:not-a-string;'
      $script:code = 1
    } else {
      $nameBytes = [System.Text.Encoding]::Unicode.GetBytes([string]$target)
      $valueBytes = [System.Text.Encoding]::Unicode.GetBytes([string]$raw)
      Emit ('NAME:' + [Convert]::ToBase64String($nameBytes) + ';')
      Emit ('KIND:' + $kind + ';')
      Emit ('VALUE:' + [Convert]::ToBase64String($valueBytes) + ';')
    }
  }
  if ($null -ne $key) { $key.Dispose() }
  $base.Dispose()
"#;

const WRITE_BODY: &str = r#"
  $name = [System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('@@NAME@@'))
  $text = [System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('@@VALUE@@'))
  $kind = [Microsoft.Win32.RegistryValueKind]@@KIND@@
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
    [Microsoft.Win32.RegistryHive]::CurrentUser,
    [Microsoft.Win32.RegistryView]::Default)
  $key = $base.OpenSubKey('Environment', $true)
  if ($null -eq $key) { $key = $base.CreateSubKey('Environment') }
  if ($null -eq $key) {
    Emit 'ERR:no-key;'
    $script:code = 1
  } else {
    $key.SetValue($name, $text, $kind)
    $key.Dispose()
    Emit 'OK;'
  }
  $base.Dispose()
"#;

const DELETE_BODY: &str = r#"
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
    [Microsoft.Win32.RegistryHive]::CurrentUser,
    [Microsoft.Win32.RegistryView]::Default)
  $key = $base.OpenSubKey('Environment', $true)
  if ($null -ne $key) {
    $target = $null
    foreach ($n in @($key.GetValueNames())) {
      if ([string]::Equals($n, 'Path', [System.StringComparison]::OrdinalIgnoreCase)) {
        $target = $n
        break
      }
    }
    if ($null -ne $target) { $key.DeleteValue($target, $false) }
    $key.Dispose()
  }
  $base.Dispose()
  Emit 'OK;'
"#;

#[cfg(test)]
mod reply {
    use super::{decode_stdout, encode_utf16, expect_ok, parse_read, REG_SZ};

    #[test]
    fn plain_markers_round_trip_the_saved_value() {
        let name = encode_utf16("Path");
        let value = encode_utf16(r"C:\VMarkPathProbe\%NAME%\bin");
        let text = format!(
            "NAME:{};\nKIND:{REG_SZ};\nVALUE:{};\n",
            b64(&name),
            b64(&value)
        );
        let saved = parse_read(&text).expect("plain reply");
        let got = saved.value.expect("value");
        assert_eq!(got.kind, REG_SZ);
        assert_eq!(got.name_utf16, name);
        assert_eq!(got.value_utf16, value);
    }

    #[test]
    fn base64_split_across_lines_still_decodes() {
        let value = encode_utf16("abc");
        let b64 = b64(&value);
        let (head, tail) = b64.split_at(2);
        let text = format!("NAME:{b64};\nKIND:2;\nVALUE:{head}\n{tail};\n");
        let saved = parse_read(&text).expect("wrapped reply");
        assert_eq!(saved.value.expect("value").value_utf16, value);
    }

    #[test]
    fn markers_inside_clixml_are_still_the_reply() {
        let text = "#< CLIXML\n<Objs><S>ABSENT;</S></Objs>\n";
        let saved = parse_read(text).expect("absent");
        assert!(saved.value.is_none());
        let ok = "<S>OK;</S>";
        expect_ok(ok).expect("ok");
        let err = expect_ok("<S>ERR:System.InvalidOperationException;</S>");
        assert!(err.is_err());
    }

    #[test]
    fn utf16_le_bom_is_decoded_before_the_markers_are_read() {
        let text = "NAME:UABhAHQAaAA=;\nKIND:1;\nVALUE:QQA=;\n";
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(encode_utf16(text));
        let decoded = decode_stdout(&bytes);
        let saved = parse_read(&decoded).expect("utf-16 reply");
        assert_eq!(saved.value.expect("value").kind, REG_SZ);
    }

    fn b64(bytes: &[u8]) -> String {
        use base64::engine::general_purpose::STANDARD;
        use base64::Engine as _;
        STANDARD.encode(bytes)
    }
}
