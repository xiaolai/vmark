//! Wire types for the coherence command surface, plus actor identity and the
//! timestamp format they carry.
//!
//! Split out of `commands.rs` for size: the shapes crossing IPC, separated from
//! the commands that produce them.
//!
//! @coordinates-with commands.rs — the module this was split from
//! @module coherence/command_types

use uuid::Uuid;

use super::types::WriterId;
use crate::ai_provider::build_command;

#[derive(Debug, Clone, serde::Deserialize)]
pub struct ResolveRequest {
    /// "accept-newer" appends a ratification; "waive" appends a waiver.
    pub action: String,
    pub txf: Uuid,
    pub input: u32,
    #[serde(default)]
    pub reason: Option<String>,
    /// D3.2: optional waiver expiry (RFC 3339); projection treats an
    /// expired waiver as absent, the record stays in history.
    #[serde(default)]
    pub expires: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ResolveReceipt {
    pub entry_id: Uuid,
    pub kind: String,
    pub resolved_against: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CoherenceStatus {
    pub initialized: bool,
    pub objects: usize,
    pub open_items: usize,
    pub quarantined: usize,
    pub writer: WriterId,
    /// True when the ledger holds entries in a format this build cannot read,
    /// so every count above is derived from a PARTIAL history.
    ///
    /// Without this the degradation is silent, which is worse than the outage
    /// it replaced: `open_items: 0` on a workspace full of them is indis-
    /// tinguishable from a clean workspace, and nothing tells the user their
    /// VMark is too old. A count nobody can trust must say so.
    pub ledger_short_read: bool,
}

pub(super) fn now_rfc3339() -> String {
    format!("{:.3}", jiff::Timestamp::now())
}

/// Strict RFC 3339 date-time parser. Jiff's timestamp parser also accepts
/// relaxed ISO forms (e.g. missing seconds or offset); ledger inputs keep the
/// RFC 3339 grammar chrono's `parse_from_rfc3339` enforced.
///
/// Jiff's `Timestamp` range is narrower than chrono's. The maximum instant is
/// `9999-12-30T22:00:00.999999999Z` UTC (`jiff::Timestamp::MAX`, leaving room
/// for the widest supported UTC offset); later instants — including
/// `9999-12-31T23:59:59Z` — fail here as out of range. The rejection is
/// deliberate: an expiry that cannot be represented must never be treated as
/// long-lived authorization.
pub(super) fn parse_rfc3339(text: &str) -> Result<jiff::Timestamp, String> {
    if !is_rfc3339_shape(text) {
        return Err("not an RFC 3339 date-time".to_string());
    }
    let leap_second = text.as_bytes()[17..19] == *b"60";
    let mut candidate = text.to_string();
    if leap_second {
        candidate.replace_range(17..19, "59");
    }
    // RFC 3339 allows arbitrary fractional precision; jiff parses nanoseconds.
    // Truncate digits past the ninth, as chrono did, instead of rejecting.
    if let Some(dot) = candidate.find('.') {
        let frac_end = candidate[dot + 1..]
            .find(|c: char| !c.is_ascii_digit())
            .map_or(candidate.len(), |i| dot + 1 + i);
        if frac_end - dot - 1 > 9 {
            candidate.replace_range(dot + 10..frac_end, "");
        }
    }
    let parsed = candidate
        .parse::<jiff::Timestamp>()
        .map_err(|e| e.to_string())?;
    if leap_second {
        parsed
            .checked_add(jiff::SignedDuration::from_secs(1))
            .map_err(|e| e.to_string())
    } else {
        Ok(parsed)
    }
}

fn is_rfc3339_shape(t: &str) -> bool {
    let b = t.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(|c| c.is_ascii_digit());
    if b.len() < 20 {
        return false;
    }
    for i in [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18] {
        if !digit(i) {
            return false;
        }
    }
    if b[4] != b'-'
        || b[7] != b'-'
        || !matches!(b[10], b'T' | b't' | b' ')
        || b[13] != b':'
        || b[16] != b':'
    {
        return false;
    }
    let mut i = 19;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while b.get(i).is_some_and(|c| c.is_ascii_digit()) {
            i += 1;
        }
        if i == start {
            return false;
        }
    }
    let tail = &t[i..];
    if tail == "Z" || tail == "z" {
        return true;
    }
    // RFC 3339 allows only ASCII `+`/`-` as the offset sign.
    let rest = tail.strip_prefix('+').or_else(|| tail.strip_prefix('-'));
    let Some(rest) = rest else {
        return false;
    };
    let rb = rest.as_bytes();
    rb.len() == 5
        && rb.iter().enumerate().all(|(j, c)| {
            if j == 2 {
                *c == b':'
            } else {
                c.is_ascii_digit()
            }
        })
        && {
            let hour = (rb[0] - b'0') * 10 + (rb[1] - b'0');
            let minute = (rb[3] - b'0') * 10 + (rb[4] - b'0');
            hour <= 23 && minute <= 59
        }
}

/// v1 actor identity (spec §5.4.3): git user.name, else OS username.
/// Never blank.
pub fn actor_identity(root: &std::path::Path) -> String {
    if let Ok(out) = build_command("git", &["config", "user.name"])
        .current_dir(root)
        .output()
    {
        if out.status.success() {
            let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !name.is_empty() {
                return name;
            }
        }
    }
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "unknown-human".to_string())
}

#[cfg(test)]
#[path = "command_types.test.rs"]
mod tests;
