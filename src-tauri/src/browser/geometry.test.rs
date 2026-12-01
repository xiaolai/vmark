//! WI-S0.3a — DOM→AppKit coordinate conversion for the native browser view.
//!
//! Found by the Codex cross-model review (v3, D3#3). The bug it caught is subtle:
//! `set_bounds` passed `getBoundingClientRect()` values straight into
//! `NSView.setFrame`. DOM rects use a TOP-left origin with y growing DOWN; an
//! unflipped AppKit `NSView` uses a BOTTOM-left origin with y growing UP. The
//! layout happened to hide it — VMark's titlebar (40px) and status bar (40px) are
//! the same height, so inverting y against the window is a no-op. Any asymmetric
//! layout (terminal open, status bar hidden) would have put the page in the wrong
//! place. `symmetric_layout_hides_the_bug` pins that trap so it cannot come back.
//!
//! Also covers the detached-webview frame and the user-input hit test.

use super::{appkit_frame_origin_y, appkit_origin_y, rect_contains};

#[test]
fn unflipped_parent_inverts_y_against_its_height() {
    // Parent 1000 tall; DOM rect 40 from the top, 900 tall (so 60 from the bottom).
    // AppKit measures from the bottom → origin.y must be 60.
    assert_eq!(appkit_origin_y(1000.0, false, 40.0, 900.0), 60.0);
}

#[test]
fn flipped_parent_passes_dom_y_through_unchanged() {
    // A flipped parent already uses a top-left origin — no conversion.
    assert_eq!(appkit_origin_y(1000.0, true, 40.0, 900.0), 40.0);
}

#[test]
fn symmetric_layout_hides_the_bug() {
    // THE TRAP. Window 1044; titlebar 40 above, status bar 40 below; the browser
    // fills 40..1004 (964 tall). Inverting gives 1044 - 40 - 964 = 40 — identical
    // to the un-converted DOM y. This is why the un-converted code *looked* right
    // in a live check, and why "it renders fine" was never evidence.
    assert_eq!(appkit_origin_y(1044.0, false, 40.0, 964.0), 40.0);
}

#[test]
fn asymmetric_layout_exposes_the_bug() {
    // Same window, but the terminal takes 240px at the bottom: the browser now
    // occupies DOM y 40..764 (724 tall). Correct AppKit origin is
    // 1044 - 40 - 724 = 280 — NOT the DOM's 40. Passing 40 through would shove the
    // page 240px too low, straight over the terminal.
    assert_eq!(appkit_origin_y(1044.0, false, 40.0, 724.0), 280.0);
}

#[test]
fn a_view_flush_to_the_bottom_has_origin_zero() {
    assert_eq!(appkit_origin_y(1000.0, false, 200.0, 800.0), 0.0);
}

#[test]
fn a_view_flush_to_the_top_has_origin_equal_to_the_remaining_gap() {
    assert_eq!(appkit_origin_y(1000.0, false, 0.0, 300.0), 700.0);
}

#[test]
fn a_view_taller_than_its_parent_yields_a_negative_origin_rather_than_panicking() {
    // Degenerate, but must not panic or wrap: a transient layout can report a rect
    // larger than the parent mid-resize.
    assert_eq!(appkit_origin_y(500.0, false, 0.0, 800.0), -300.0);
}

#[test]
fn an_attached_webview_converts_against_its_parent() {
    assert_eq!(
        appkit_frame_origin_y(Some((1000.0, false)), 40.0, 900.0),
        60.0
    );
    assert_eq!(
        appkit_frame_origin_y(Some((1000.0, true)), 40.0, 900.0),
        40.0
    );
}

#[test]
fn a_detached_webview_keeps_the_dom_y() {
    // Even where an unflipped parent would have inverted it.
    assert_eq!(appkit_frame_origin_y(None, 40.0, 900.0), 40.0);
    assert_eq!(appkit_frame_origin_y(None, 0.0, 0.0), 0.0);
}

#[test]
fn hit_test_edges_are_inclusive() {
    let (origin, size) = ((10.0, 20.0), (100.0, 50.0));
    for corner in [(10.0, 20.0), (110.0, 20.0), (10.0, 70.0), (110.0, 70.0)] {
        assert!(rect_contains(origin, size, corner), "corner {corner:?}");
    }
    assert!(rect_contains(origin, size, (60.0, 45.0)));
}

#[test]
fn hit_test_rejects_points_just_outside_each_edge() {
    let (origin, size) = ((10.0, 20.0), (100.0, 50.0));
    for outside in [
        (9.999, 45.0),
        (110.001, 45.0),
        (60.0, 19.999),
        (60.0, 70.001),
    ] {
        assert!(!rect_contains(origin, size, outside), "point {outside:?}");
    }
}

#[test]
fn hit_test_handles_negative_origins_and_degenerate_rects() {
    assert!(rect_contains((-50.0, -50.0), (100.0, 100.0), (-50.0, 0.0)));
    assert!(!rect_contains((-50.0, -50.0), (100.0, 100.0), (-50.1, 0.0)));
    // A zero-size rect contains only its own origin.
    assert!(rect_contains((5.0, 5.0), (0.0, 0.0), (5.0, 5.0)));
    assert!(!rect_contains((5.0, 5.0), (0.0, 0.0), (5.0, 5.1)));
    // A negative size contains nothing, not even its origin.
    assert!(!rect_contains((5.0, 5.0), (-1.0, 10.0), (5.0, 6.0)));
}

#[test]
fn a_nan_point_is_never_inside() {
    let (origin, size) = ((0.0, 0.0), (100.0, 100.0));
    assert!(!rect_contains(origin, size, (f64::NAN, 50.0)));
    assert!(!rect_contains(origin, size, (50.0, f64::NAN)));
}
