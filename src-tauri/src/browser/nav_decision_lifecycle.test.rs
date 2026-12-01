//! Tests for `nav_decision.rs`'s lifecycle rules: which states a failed load
//! settles, the live-ticket match the commit and callback checks share, and the
//! fallback id an untracked load reports. The delegate applying them is
//! macOS-only; the rules are not.

use super::*;

#[test]
fn a_failed_load_settles_only_a_tab_that_was_mid_load() {
    let table = [
        (None, false),
        (Some(Lifecycle::Creating), true),
        (Some(Lifecycle::Live), false),
        (Some(Lifecycle::Navigating), true),
        (Some(Lifecycle::Crashed), false),
        (Some(Lifecycle::Destroyed), false),
    ];
    for (lifecycle, settles) in table {
        assert_eq!(settles_failed_load(lifecycle), settles, "{lifecycle:?}");
    }
}

#[test]
fn only_the_live_ticket_matches() {
    assert!(ticket_matches(Some("nav-t1-3"), "nav-t1-3"));
    assert!(!ticket_matches(Some("nav-t1-3"), "nav-t1-2"));
    // Exact match: no prefix, case or whitespace leniency.
    assert!(!ticket_matches(Some("nav-t1-3"), "nav-t1-30"));
    assert!(!ticket_matches(Some("nav-t1-3"), "NAV-t1-3"));
    assert!(!ticket_matches(Some("nav-t1-3"), "nav-t1-3 "));
}

#[test]
fn no_live_ticket_matches_nothing() {
    assert!(!ticket_matches(None, "nav-t1-3"));
    assert!(!ticket_matches(None, ""));
}

#[test]
fn the_fallback_id_is_namespaced_by_tab() {
    assert_eq!(fallback_navigation_id("tab-7"), "legacy-tab-7");
    assert_ne!(fallback_navigation_id("a"), fallback_navigation_id("b"));
    assert_eq!(fallback_navigation_id(""), "legacy-");
}

#[test]
fn the_fallback_id_is_never_a_live_ticket() {
    // Minted ids are `nav-<tab>-<seq>`; the fallback cannot take that shape.
    for tab in ["t1", "nav-t1-3", ""] {
        assert!(
            !ticket_matches(Some("nav-t1-3"), &fallback_navigation_id(tab)),
            "{tab:?}"
        );
    }
}
