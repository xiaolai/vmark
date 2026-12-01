//! Pure geometry for the native browser view.
//!
//! The frontend measures the reserved viewport with `getBoundingClientRect()`,
//! which is a **DOM** rect: top-left origin, y growing **down**. AppKit's `NSView`
//! is bottom-left with y growing **up** — unless the parent view reports
//! `isFlipped == true`. Converting between them is arithmetic, not objc2, so it
//! lives here where it can actually be tested.
//!
//! The user-input monitor's hit test (is a window point inside a webview's
//! bounds?) is the same kind of arithmetic and lives here for the same reason.
//!
//! @coordinates-with browser/surface_macos.rs — set_bounds applies this
//! @coordinates-with browser/surface_view_macos.rs — frame_for_dom_rect applies this
//! @coordinates-with browser/user_input_resolve_macos.rs — the hit test uses rect_contains
//! @module browser/geometry

/// The AppKit `origin.y` for a child whose DOM-space top edge is `dom_y` and whose
/// height is `height`, inside a parent of height `parent_height`.
///
/// - `parent_is_flipped == true`  → the parent already uses a top-left origin, so
///   the DOM value passes through unchanged.
/// - `parent_is_flipped == false` (AppKit's default) → y is measured from the
///   **bottom**, so it must be inverted: `parent_height - dom_y - height`.
///
/// Beware the symmetric-layout trap: when the space above and below the child are
/// equal, the inversion is a no-op and an un-converted implementation looks correct.
/// See `geometry.test.rs`.
pub fn appkit_origin_y(
    parent_height: f64,
    parent_is_flipped: bool,
    dom_y: f64,
    height: f64,
) -> f64 {
    if parent_is_flipped {
        dom_y
    } else {
        parent_height - dom_y - height
    }
}

/// [`appkit_origin_y`] for a webview that may have no parent: `parent` is the
/// parent's `(height, is_flipped)`, or `None` when the webview is detached
/// mid-teardown. Detached, nothing will be seen either way, so the DOM value is
/// kept rather than a frame invented.
pub fn appkit_frame_origin_y(parent: Option<(f64, bool)>, dom_y: f64, height: f64) -> f64 {
    match parent {
        Some((parent_height, parent_is_flipped)) => {
            appkit_origin_y(parent_height, parent_is_flipped, dom_y, height)
        }
        None => dom_y,
    }
}

/// Is `point` inside the rect at `origin` with `size`, edges INCLUSIVE? All three
/// are in the same (view-local) coordinate space. Inclusive so a click on a
/// view's very edge still belongs to that view. A negative size contains nothing
/// and a NaN coordinate is never inside: every comparison with NaN is false.
pub fn rect_contains(origin: (f64, f64), size: (f64, f64), point: (f64, f64)) -> bool {
    let (ox, oy) = origin;
    let (w, h) = size;
    let (px, py) = point;
    px >= ox && px <= ox + w && py >= oy && py <= oy + h
}

#[cfg(test)]
#[path = "geometry.test.rs"]
mod tests;
