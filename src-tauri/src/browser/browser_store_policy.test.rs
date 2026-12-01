//! Tests for `browser_store_policy.rs`: the posture × macOS store decision, the
//! store identity (pinned to golden strings, because it names on-disk stores) and
//! the named-store cap.

use super::*;

// The three macOS versions the plan pins: 13 (no identified stores), 14 (the
// floor where they appear), 26 (a modern release — same behaviour as 14).
const V13: i64 = 13;
const V14: i64 = 14;
const V26: i64 = 26;

#[test]
fn human_gets_identified_store_on_14_plus_only() {
    assert_eq!(
        store_policy(AutomationMode::Human, None, V13),
        StorePolicy::Default
    );
    assert_eq!(
        store_policy(AutomationMode::Human, None, V14),
        StorePolicy::HumanPersistent
    );
    assert_eq!(
        store_policy(AutomationMode::Human, None, V26),
        StorePolicy::HumanPersistent
    );
}

#[test]
fn ai_shared_tracks_human_exactly() {
    // AiShared operates in the human's context, so it must land on the SAME
    // store as Human at every version — that is what "shared" means.
    for v in [V13, V14, V26] {
        assert_eq!(
            store_policy(AutomationMode::AiShared, None, v),
            store_policy(AutomationMode::Human, None, v),
            "AiShared and Human diverged at macOS {v}"
        );
    }
}

#[test]
fn ai_shared_ignores_a_stray_profile() {
    // AiShared never carries a named profile in practice; if one leaks in it
    // must not turn AiShared into a named-profile store.
    assert_eq!(
        store_policy(AutomationMode::AiShared, Some("p1"), V14),
        StorePolicy::HumanPersistent
    );
}

#[test]
fn unnamed_sandbox_is_always_the_shared_ephemeral_store() {
    for v in [V13, V14, V26] {
        assert_eq!(
            store_policy(AutomationMode::AiSandbox, None, v),
            StorePolicy::SharedSandbox
        );
        // An empty name is not a name.
        assert_eq!(
            store_policy(AutomationMode::AiSandbox, Some(""), v),
            StorePolicy::SharedSandbox
        );
    }
}

#[test]
fn named_sandbox_is_persistent_on_14_plus_ephemeral_below() {
    assert_eq!(
        store_policy(AutomationMode::AiSandbox, Some("work"), V13),
        StorePolicy::NamedEphemeral("work".into())
    );
    assert_eq!(
        store_policy(AutomationMode::AiSandbox, Some("work"), V14),
        StorePolicy::NamedPersistent("work".into())
    );
    assert_eq!(
        store_policy(AutomationMode::AiSandbox, Some("work"), V26),
        StorePolicy::NamedPersistent("work".into())
    );
}

#[test]
fn a_sandbox_profile_named_like_the_human_key_is_still_a_named_profile() {
    // The collision-safety property at the decision layer: a profile called
    // "vmark-human-browsing" resolves to a NAMED profile arm, never the
    // HumanPersistent arm. The adapter's separate namespace then guarantees
    // the two never share a UUID.
    assert_eq!(
        store_policy(AutomationMode::AiSandbox, Some("vmark-human-browsing"), V14),
        StorePolicy::NamedPersistent("vmark-human-browsing".into())
    );
    assert_ne!(
        store_policy(AutomationMode::AiSandbox, Some("vmark-human-browsing"), V14),
        StorePolicy::HumanPersistent
    );
}

#[test]
fn the_14_boundary_is_exact() {
    // Off-by-one guard: 13 is below, 14 is at, the floor.
    assert_eq!(
        store_policy(AutomationMode::Human, None, MIN_IDENTIFIED_STORE_MACOS - 1),
        StorePolicy::Default
    );
    assert_eq!(
        store_policy(AutomationMode::Human, None, MIN_IDENTIFIED_STORE_MACOS),
        StorePolicy::HumanPersistent
    );
}

// ---- store identity ---------------------------------------------------------

/// Golden identities computed from the derivation that shipped before it moved
/// here. They name on-disk stores: if one changes, every saved login for that
/// store is silently orphaned, so these must never be "updated to match".
const WORK_PROFILE_UUID: &str = "8BFFB8FE-462B-4FEE-B39D-8EE9D4359591";
const HUMAN_UUID: &str = "C57ED8FC-5584-4151-9473-1263BC831BF9";

#[test]
fn store_identities_match_the_shipped_derivation() {
    assert_eq!(profile_uuid_string("work"), WORK_PROFILE_UUID);
    assert_eq!(human_uuid_string(), HUMAN_UUID);
}

#[test]
fn a_profile_named_like_the_human_store_gets_a_different_identity() {
    let alias = profile_uuid_string("vmark-human-browsing");
    assert_eq!(alias, "5B0A7D8F-31B4-4CC7-A2E2-250039E93F42");
    assert_ne!(alias, human_uuid_string());
}

#[test]
fn profile_identity_is_deterministic_and_distinct_per_name() {
    assert_eq!(profile_uuid_string("a"), profile_uuid_string("a"));
    assert_ne!(profile_uuid_string("a"), profile_uuid_string("b"));
    // Case is part of the name.
    assert_ne!(profile_uuid_string("Work"), profile_uuid_string("work"));
    // The empty name still yields a well-formed identity (the policy never asks
    // for it, but the derivation is total).
    assert_eq!(profile_uuid_string("").len(), 36);
}

/// Parse the canonical string back to its 16 bytes.
fn uuid_bytes(s: &str) -> Vec<u8> {
    let hex: String = s.chars().filter(|c| *c != '-').collect();
    (0..16)
        .map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).expect("hex"))
        .collect()
}

#[test]
fn version_and_variant_bits_are_forced_whatever_the_digest() {
    for fill in [0x00u8, 0xFF, 0x5A, 0xA5] {
        let s = uuid_string_from_digest(&[fill; 32]);
        let b = uuid_bytes(&s);
        assert_eq!(b[6] >> 4, 0x4, "version nibble for fill {fill:#04x}: {s}");
        assert_eq!(b[8] >> 6, 0b10, "variant bits for fill {fill:#04x}: {s}");
    }
}

#[test]
fn identity_is_canonical_uppercase_8_4_4_4_12() {
    let s = uuid_string_from_digest(&[0xAB; 32]);
    assert_eq!(s, "ABABABAB-ABAB-4BAB-ABAB-ABABABABABAB");
    let groups: Vec<usize> = s.split('-').map(str::len).collect();
    assert_eq!(groups, vec![8, 4, 4, 4, 12]);
}

#[test]
fn only_the_first_16_digest_bytes_contribute() {
    let base = [0x11u8; 32];
    let mut tail_changed = base;
    tail_changed[16] = 0xEE;
    tail_changed[31] = 0xEE;
    assert_eq!(
        uuid_string_from_digest(&base),
        uuid_string_from_digest(&tail_changed)
    );
}

// ---- named-store cap ---------------------------------------------------------

#[test]
fn a_cached_name_is_reused_even_at_the_cap() {
    let cap = MAX_NAMED_STORES;
    assert_eq!(named_store_slot(true, 0, cap), NamedStoreSlot::Reuse);
    assert_eq!(named_store_slot(true, cap, cap), NamedStoreSlot::Reuse);
    assert_eq!(named_store_slot(true, cap + 5, cap), NamedStoreSlot::Reuse);
}

#[test]
fn a_new_name_fails_closed_at_the_cap_boundary() {
    let cap = MAX_NAMED_STORES;
    assert_eq!(named_store_slot(false, 0, cap), NamedStoreSlot::Insert);
    assert_eq!(
        named_store_slot(false, cap - 1, cap),
        NamedStoreSlot::Insert
    );
    assert_eq!(named_store_slot(false, cap, cap), NamedStoreSlot::Refuse);
    assert_eq!(
        named_store_slot(false, cap + 1, cap),
        NamedStoreSlot::Refuse
    );
    // A zero cap admits nothing new.
    assert_eq!(named_store_slot(false, 0, 0), NamedStoreSlot::Refuse);
}

#[test]
fn identified_stores_start_exactly_at_the_floor() {
    assert!(!has_identified_stores(MIN_IDENTIFIED_STORE_MACOS - 1));
    assert!(has_identified_stores(MIN_IDENTIFIED_STORE_MACOS));
    assert!(has_identified_stores(26));
}
