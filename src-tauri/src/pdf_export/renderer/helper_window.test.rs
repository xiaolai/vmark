//! Regression tests for the WebView2 print-helper sizing policy (#1808).

use super::*;

/// Tauri's `WebviewWindowBuilder` default inner size, in logical pixels.
const TAURI_DEFAULT_INNER_SIZE: (u32, u32) = (800, 600);
/// One A4 sheet at 96 DPI: 210mm x 297mm in CSS pixels.
const A4_SHEET_PX: (u32, u32) = (794, 1123);

#[test]
fn the_visible_print_helper_is_sized_for_a_sheet_and_maximized() {
    let sizing = helper_window_sizing(true);
    assert!(
        sizing.maximized,
        "WebView2 keeps its print preview inside the webview control, so the visible helper must be maximized"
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
        width >= A4_SHEET_PX.0 && height >= A4_SHEET_PX.1,
        "initial size {width}x{height} must fit one A4 sheet ({A4_SHEET_PX:?})"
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
