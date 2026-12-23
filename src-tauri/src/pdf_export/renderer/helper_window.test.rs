//! Regression tests for the WebView2 print-helper sizing policy (#1808).

use super::*;

/// Tauri's `WebviewWindowBuilder` default inner size, in logical pixels.
const TAURI_DEFAULT_INNER_SIZE: (u32, u32) = (800, 600);
/// One A4 sheet at 96 DPI: 210mm x 297mm in CSS pixels.
const A4_SHEET_PX: (u32, u32) = (794, 1123);

#[test]
fn the_visible_print_helper_is_explicitly_sized_at_least_one_sheet_tall() {
    let sizing = helper_window_sizing(true);
    assert!(
        !sizing.maximized,
        "maximizing overrides the explicit inner size and caps the control to the monitor work area, shorter than one A4 sheet on common 1080p displays"
    );
    let (width, height) = sizing
        .inner_size
        .expect("the visible print helper must not keep Tauri's default inner size");
    assert_ne!(
        (width, height),
        TAURI_DEFAULT_INNER_SIZE,
        "800x600 is smaller than one A4 sheet and truncated the preview (#1808)"
    );
    assert!(
        height >= A4_SHEET_PX.1,
        "explicit inner height {height} must be at least one A4 sheet tall ({} logical px at 96 DPI)",
        A4_SHEET_PX.1
    );
    assert!(
        width >= A4_SHEET_PX.0,
        "explicit inner width {width} must fit one A4 sheet ({}) logical px wide",
        A4_SHEET_PX.0
    );
}

#[test]
fn the_hidden_export_helper_keeps_tauris_default_sizing() {
    assert_eq!(
        helper_window_sizing(false),
        HelperWindowSizing {
            inner_size: None,
            maximized: false,
        },
        "PrintToPdf takes its page box from PageSpec, so the hidden export helper stays unmaximized and unsized"
    );
}
