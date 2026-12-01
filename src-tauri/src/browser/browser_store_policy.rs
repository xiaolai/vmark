//! Pure data-store selection policy for browser postures (D6v2).
//!
//! `store_policy(mode, profile, macos_major)` is the ONE place the "which
//! `WKWebsiteDataStore` does this tab get?" decision lives. It is deliberately
//! platform-independent and side-effect-free so the whole decision table can be
//! unit-tested for every posture × macOS version WITHOUT a device or a WebKit
//! object — `browser_store_macos.rs` is the impure adapter that maps each arm to
//! an actual store, and that mapping is the only thing a device could exercise.
//!
//! ## What D6v2 changes
//!
//! Before this phase, Human and AiShared tabs left the `WKWebViewConfiguration`
//! default store (the app-wide OS default). D6v2 gives VMark human browsing its
//! own **identified persistent** store on macOS 14+, so a browsed page's cookies
//! and localStorage are isolated from the app's own webview and from every other
//! app that shares the default store. The cost is a one-time migration: existing
//! Human-tab logins do not carry over, and a downgrade re-shows the old default
//! store (disclosed in the PR body and the release note).
//!
//! ## macOS ≤ 13 is honest, not silent
//!
//! `dataStoreForIdentifier:` is macOS 14+. Below 14 there is no identified store,
//! so Human/AiShared fall back to [`StorePolicy::Default`] — the isolation goal is
//! simply **not met** there, and the arm says so rather than pretending. A named
//! AI profile still gets a *distinct* non-persistent store below 14 (isolated, not
//! persistent) — never the shared singleton, which would collapse cross-profile
//! isolation.
//!
//! ## Human identity is a SEPARATE namespace from AI profiles (collision safety)
//!
//! The plan's shorthand reads `uuid_for_profile("vmark-human-browsing")`, but AI
//! profile names validate as `[A-Za-z0-9._-]{1,64}` — so a sandbox profile named
//! `vmark-human-browsing` would derive the SAME UUID and alias the human store,
//! reading the human's cookies from inside the sandbox. [`StorePolicy::HumanPersistent`]
//! is therefore a distinct arm; the adapter derives its UUID from a namespace no
//! AI-profile input can produce ([`human_uuid_string`]). The
//! mechanism the plan named (a deterministic identified store) is unchanged; only
//! the derivation input is separated so the sandbox boundary holds.
//!
//! ## Store identity and the cap are decided here too
//!
//! The UUID a store is identified by ([`profile_uuid_string`], [`human_uuid_string`])
//! and the 32-store cap ([`named_store_slot`]) are plain values, so they live
//! beside the decision rather than in the objc2 adapter. The identity is
//! persistent on-disk state: `browser_store_policy.test.rs` pins golden strings,
//! so a change to the derivation that would orphan every saved login fails a test
//! instead of shipping.

use crate::browser::registry::AutomationMode;
use sha2::{Digest, Sha256};

/// The macOS major version at or above which `dataStoreForIdentifier:` exists.
pub const MIN_IDENTIFIED_STORE_MACOS: i64 = 14;

/// Cap on distinct named stores held at once — bounds an AI that opens `p1`, `p2`, …
/// to grow persistent stores without limit. Enforced by [`named_store_slot`].
pub const MAX_NAMED_STORES: usize = 32;

/// The store a tab should be given, as a pure decision. The adapter in
/// `browser_store_macos.rs` maps each arm to a `WKWebsiteDataStore`; the cache of
/// live named stores is per-name runtime state held there, and [`named_store_slot`]
/// decides what it may do with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StorePolicy {
    /// Leave the `WKWebViewConfiguration` default (the OS default persistent
    /// store). Human/AiShared on macOS ≤ 13 — the isolation goal is NOT met here.
    Default,
    /// The app-lifetime **shared non-persistent** store for UNNAMED AI sandbox
    /// tabs. Ephemeral by design: a throwaway sandbox keeps nothing.
    SharedSandbox,
    /// VMark's **identified persistent** human-browsing store (macOS 14+ Human and
    /// AiShared). Its identity is fixed and namespaced apart from AI profiles.
    HumanPersistent,
    /// A named AI profile's OWN identified **persistent** store (macOS 14+), so a
    /// login persists for later reuse by name.
    NamedPersistent(String),
    /// A named AI profile's OWN **distinct non-persistent** store (macOS ≤ 13):
    /// isolated but not persistent. Never the shared singleton.
    NamedEphemeral(String),
}

/// Decide the store for a tab. Inputs are exactly what the creation seam already
/// holds (`surface_create_macos.rs`): the resolved posture, its optional named
/// profile (AiSandbox only), and the host's macOS major version.
///
/// An empty profile name is treated as no profile — the same normalization the
/// adapter applied before, kept here so the decision is total.
pub fn store_policy(mode: AutomationMode, profile: Option<&str>, macos_major: i64) -> StorePolicy {
    let named = profile.filter(|name| !name.is_empty());
    match mode {
        AutomationMode::AiSandbox => match named {
            Some(name) if has_identified_stores(macos_major) => {
                StorePolicy::NamedPersistent(name.to_string())
            }
            Some(name) => StorePolicy::NamedEphemeral(name.to_string()),
            None => StorePolicy::SharedSandbox,
        },
        AutomationMode::Human | AutomationMode::AiShared => {
            if has_identified_stores(macos_major) {
                StorePolicy::HumanPersistent
            } else {
                StorePolicy::Default
            }
        }
    }
}

/// Does this macOS have identified (`dataStoreForIdentifier:`) stores? Also decides
/// what forgetting a profile means: below the floor a named store is
/// non-persistent, so dropping the cached handle is the whole revocation; at or
/// above it the on-disk store must be removed too.
pub fn has_identified_stores(macos_major: i64) -> bool {
    macos_major >= MIN_IDENTIFIED_STORE_MACOS
}

/// What the named-store cache may do for a requested profile name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NamedStoreSlot {
    /// The name already has a store: hand that one back.
    Reuse,
    /// A new name with room under the cap: build and cache its store.
    Insert,
    /// A new name at the cap: refuse (`PROFILE_STORE_LIMIT`), never fall back to
    /// the shared sandbox store — that would collapse cross-profile isolation.
    Refuse,
}

/// Decide the named-store cache move. `cached` is whether the name already has a
/// store; `held` is how many stores the cache holds. An existing name is reused
/// even at the cap: refusing it would strand a profile that already has a store.
pub fn named_store_slot(cached: bool, held: usize, cap: usize) -> NamedStoreSlot {
    if cached {
        NamedStoreSlot::Reuse
    } else if held >= cap {
        NamedStoreSlot::Refuse
    } else {
        NamedStoreSlot::Insert
    }
}

/// Namespace for a named AI profile's store identity. Never change it: the
/// identity names an on-disk store, and a new namespace orphans every saved login.
const PROFILE_NAMESPACE: &[u8] = b"vmark.browser.profile:";
/// Namespace for the human-browsing store. It has no name component, and every
/// profile input hashes after [`PROFILE_NAMESPACE`], so no profile can collide.
const HUMAN_NAMESPACE: &[u8] = b"vmark.browser.human";

/// The canonical (uppercase, hyphenated) RFC-4122 version-4 UUID string formed
/// from the first 16 bytes of `digest`, with the version and variant bits forced.
pub fn uuid_string_from_digest(digest: &[u8; 32]) -> String {
    let mut b = [0u8; 16];
    b.copy_from_slice(&digest[..16]);
    b[6] = (b[6] & 0x0F) | 0x40; // version 4
    b[8] = (b[8] & 0x3F) | 0x80; // RFC 4122 variant
    let hex: Vec<String> = b.iter().map(|byte| format!("{byte:02X}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        hex[0..4].concat(),
        hex[4..6].concat(),
        hex[6..8].concat(),
        hex[8..10].concat(),
        hex[10..16].concat()
    )
}

fn sha256_of(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

/// The deterministic store identity for AI profile `name`: the same name always
/// resolves to the same persistent store.
pub fn profile_uuid_string(name: &str) -> String {
    uuid_string_from_digest(&sha256_of(&[PROFILE_NAMESPACE, name.as_bytes()]))
}

/// The store identity of VMark's human-browsing store.
pub fn human_uuid_string() -> String {
    uuid_string_from_digest(&sha256_of(&[HUMAN_NAMESPACE]))
}

#[cfg(test)]
#[path = "browser_store_policy.test.rs"]
mod tests;
