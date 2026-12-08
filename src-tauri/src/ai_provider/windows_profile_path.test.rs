//! Windows-only proof that `windows_profile_path` reads HKCU\Environment\Path.
//!
//! The probe joins the inherited PATH ahead of the Machine and User registry
//! values inside PowerShell, which the macOS harness cannot run. Seeding goes
//! through `build_command` and the User hive only — never the Machine hive,
//! and never `setx` (it truncates at 1024 characters). The previous value's
//! unexpanded UTF-16LE bytes and its `GetValueKind` are put back by a `Drop`
//! guard, including when an assertion unwinds. The process PATH is not
//! changed, and nothing here prints a PATH.

use std::io::{Read, Write};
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
    if lines_of(stdout).any(|line| line == "OK")
        && !lines_of(stdout).any(|line| line.starts_with("ERR:"))
    {
        Ok(())
    } else {
        Err(err_token(stdout).unwrap_or_else(|| "powershell.exe returned no OK".into()))
    }
}

fn parse_read(stdout: &str) -> Result<SavedUserPath, String> {
    if let Some(err) = err_token(stdout) {
        return Err(err);
    }
    let lines: Vec<&str> = lines_of(stdout).collect();
    if lines.contains(&"ABSENT") {
        return Ok(SavedUserPath { value: None });
    }
    let mut name = None;
    let mut kind = None;
    let mut value = None;
    for line in lines {
        if let Some(rest) = line.strip_prefix("NAME:") {
            name = Some(decode_b64(rest)?);
        } else if let Some(rest) = line.strip_prefix("KIND:") {
            kind = Some(
                rest.parse::<i32>()
                    .map_err(|_| "registry read returned a bad kind".to_string())?,
            );
        } else if let Some(rest) = line.strip_prefix("VALUE:") {
            value = Some(decode_b64(rest)?);
        }
    }
    match (name, kind, value) {
        (Some(name_utf16), Some(kind), Some(value_utf16)) => {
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
        _ => Err("registry read returned an unexpected reply".into()),
    }
}

fn err_token(stdout: &str) -> Option<String> {
    lines_of(stdout).find_map(|line| {
        line.strip_prefix("ERR:")
            .map(|kind| format!("registry helper failed ({kind})"))
    })
}

fn lines_of(text: &str) -> impl Iterator<Item = &str> {
    text.lines().map(str::trim).filter(|line| !line.is_empty())
}

fn run_powershell(script: &str) -> Result<String, String> {
    let mut child = super::build_command(
        "powershell.exe",
        &["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"],
    )
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|_| "failed to spawn powershell.exe".to_string())?;
    {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "powershell stdin was not piped".to_string())?;
        stdin
            .write_all(script.as_bytes())
            .map_err(|_| "failed to write the powershell script".to_string())?;
    }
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
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16_le_lossy(rest);
    }
    if bytes.len() >= 4
        && bytes.len().is_multiple_of(2)
        && bytes.iter().skip(1).step_by(2).all(|b| *b == 0)
    {
        return utf16_le_lossy(bytes);
    }
    String::from_utf8_lossy(bytes).into_owned()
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
$utf8 = New-Object System.Text.UTF8Encoding $false
$script:writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$script:writer.AutoFlush = $true
function Emit([string]$line) { $script:writer.WriteLine($line) }
try {
"#;

const PS_TAIL: &str = r#"
} catch {
  Emit ('ERR:' + $_.Exception.GetType().FullName)
  $script:code = 1
} finally {
  if ($null -ne $script:writer) { $script:writer.Dispose() }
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
    Emit 'ABSENT'
  } else {
    $kind = [int]$key.GetValueKind($target)
    $opts = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
    $raw = $key.GetValue($target, $null, $opts)
    if ($kind -ne 1 -and $kind -ne 2) {
      Emit 'ERR:unsupported-kind'
      $script:code = 1
    } elseif ($null -eq $raw -or $raw -isnot [string]) {
      Emit 'ERR:not-a-string'
      $script:code = 1
    } else {
      $nameBytes = [System.Text.Encoding]::Unicode.GetBytes([string]$target)
      $valueBytes = [System.Text.Encoding]::Unicode.GetBytes([string]$raw)
      Emit ('NAME:' + [Convert]::ToBase64String($nameBytes))
      Emit ('KIND:' + $kind)
      Emit ('VALUE:' + [Convert]::ToBase64String($valueBytes))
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
    Emit 'ERR:no-key'
    $script:code = 1
  } else {
    $key.SetValue($name, $text, $kind)
    $key.Dispose()
    Emit 'OK'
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
  Emit 'OK'
"#;
