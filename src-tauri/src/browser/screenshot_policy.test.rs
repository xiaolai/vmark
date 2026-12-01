//! Tests for `screenshot_policy.rs`: the width cap's boundaries, the completion
//! precheck's precedence, and how a settled or unsettled capture becomes the
//! command result (the reason tokens are pinned, being observable contract).

use super::*;

#[test]
fn width_is_capped_only_above_the_cap() {
    assert_eq!(
        snapshot_width_cap(MAX_SNAPSHOT_WIDTH + 0.5),
        Some(MAX_SNAPSHOT_WIDTH)
    );
    assert_eq!(snapshot_width_cap(5120.0), Some(MAX_SNAPSHOT_WIDTH));
    assert_eq!(snapshot_width_cap(f64::INFINITY), Some(MAX_SNAPSHOT_WIDTH));
    // At the cap and below it the natural width stands: never upscale.
    assert_eq!(snapshot_width_cap(MAX_SNAPSHOT_WIDTH), None);
    assert_eq!(snapshot_width_cap(800.0), None);
}

#[test]
fn an_unlaid_out_or_nonsense_width_keeps_the_natural_size() {
    assert_eq!(snapshot_width_cap(0.0), None);
    assert_eq!(snapshot_width_cap(-1.0), None);
    assert_eq!(snapshot_width_cap(f64::NAN), None);
}

#[test]
fn the_cap_is_positive_so_the_ns_number_write_is_valid() {
    const {
        assert!(MAX_SNAPSHOT_WIDTH > 0.0);
    }
}

#[test]
fn precheck_lets_only_an_errorless_image_through() {
    assert_eq!(snapshot_precheck(false, true), Ok(()));
    assert_eq!(snapshot_precheck(false, false), Err(SNAPSHOT_EMPTY));
    assert_eq!(snapshot_precheck(true, false), Err(SNAPSHOT_FAILED));
}

#[test]
fn an_error_wins_even_when_an_image_came_with_it() {
    assert_eq!(snapshot_precheck(true, true), Err(SNAPSHOT_FAILED));
}

#[test]
fn reason_tokens_are_stable() {
    assert_eq!(SNAPSHOT_FAILED, "SNAPSHOT_FAILED");
    assert_eq!(SNAPSHOT_EMPTY, "SNAPSHOT_EMPTY");
    assert_eq!(SCREENSHOT_TIMEOUT, "SCREENSHOT_TIMEOUT");
}

#[test]
fn a_settled_capture_is_base64_of_its_bytes() {
    assert_eq!(
        finish_capture(Some(Ok(b"jpeg".to_vec()))),
        Ok("anBlZw==".to_string())
    );
    // An empty encode is still a result, not a failure: the encoder decides that.
    assert_eq!(finish_capture(Some(Ok(Vec::new()))), Ok(String::new()));
}

#[test]
fn a_failed_capture_carries_its_token_unclassified() {
    assert_eq!(
        finish_capture(Some(Err("SNAPSHOT_NO_TIFF"))),
        Err(NativeSurfaceError::Unclassified("SNAPSHOT_NO_TIFF".into()))
    );
}

#[test]
fn a_handler_that_never_fired_is_a_timeout() {
    assert_eq!(
        finish_capture(None),
        Err(NativeSurfaceError::Unclassified(SCREENSHOT_TIMEOUT.into()))
    );
}
