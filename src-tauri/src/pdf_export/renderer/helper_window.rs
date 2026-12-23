//! Sizing policy for the throwaway WebView2 render/print window.
//!
//! Purpose: WebView2 draws its browser print dialog's preview inside the
//! webview control and keeps the preview within the control's bounds
//! (WebView2Feedback Print spec); a control shorter than one A4 sheet
//! constrains the preview and truncates the document (#1808). Tauri's
//! default helper window is 800x600 logical pixels — smaller than one A4
//! sheet at 96 DPI (1123 logical px tall) — so the visible print helper
//! gets an explicit inner size at least one sheet tall plus room for preview
//! chrome, and is NOT maximized: maximizing would override the explicit
//! size and cap the control to the monitor work area, shorter than a sheet
//! on common 1080p displays. The hidden export helper keeps Tauri's
//! default: `PrintToPdf` takes its page box from `PageSpec`, not from the
//! control bounds.
//!
//! Pure and compiled on every platform, although only Windows drives it, so
//! the sizing is pinned by `cargo test` on the host where WebView2 only
//! cross-compiles. The print HTML/CSS itself paginates correctly in
//! Chromium (200 paragraphs render as 12 A4 pages), so this policy targets
//! WebView2's preview confinement, not document layout; complete multipage
//! output on Windows still needs a Windows runtime check.
//!
//! @coordinates-with windows_nav.rs — applies the sizing when building the window
//! @coordinates-with windows_print.rs — asks for the visible print helper
//! @coordinates-with windows.rs — asks for the hidden export helper
//! @module pdf_export/renderer/helper_window

/// Initial inner size for the visible print helper: at least one full A4
/// sheet at 96 DPI (210mm x 297mm = 794x1123 CSS px) tall (1280 leaves room
/// for preview chrome) and wide enough for the sheet.
const PRINT_HELPER_INNER_SIZE: (u32, u32) = (1024, 1280);

/// How `windows_nav.rs` sizes the throwaway webview window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct HelperWindowSizing {
    /// Explicit initial `inner_size` in logical pixels; `None` keeps
    /// Tauri's default.
    pub(super) inner_size: Option<(u32, u32)>,
    /// Whether the window is maximized once created.
    pub(super) maximized: bool,
}

/// The sizing for a helper window: the visible print helper gets an explicit
/// inner size at least one A4 sheet tall and stays unmaximized so that size
/// governs; the hidden export helper keeps the default.
pub(super) fn helper_window_sizing(visible: bool) -> HelperWindowSizing {
    if visible {
        HelperWindowSizing {
            inner_size: Some(PRINT_HELPER_INNER_SIZE),
            maximized: false,
        }
    } else {
        HelperWindowSizing {
            inner_size: None,
            maximized: false,
        }
    }
}

#[cfg(test)]
#[path = "helper_window.test.rs"]
mod tests;
