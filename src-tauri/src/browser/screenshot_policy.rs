//! Pure decisions behind the native screenshot (`screenshot_macos.rs`).
//!
//! The adapter is objc2 glue around `takeSnapshotWithConfiguration:`; what it
//! decides — whether to cap the capture width, which stable reason token a failed
//! completion carries, and how a settled (or never-settled) capture becomes the
//! command's result — is plain data, so it lives here and is unit-tested on every
//! target without a WebKit object.
//!
//! The reason tokens are the stable vocabulary a failed capture reports through
//! `NativeSurfaceError::Unclassified`; they are part of the observable contract,
//! so the tests pin them.

use crate::browser::native_failure::NativeSurfaceError;
use base64::Engine as _;

/// Hard cap on the captured width (points). Bounding pixels at the *source* — via
/// `WKSnapshotConfiguration.snapshotWidth`, before encoding — is what actually
/// keeps a large or high-DPI page from ballooning the base64 payload handed to
/// the model; JPEG quality alone does not. A wide page is scaled down (aspect
/// preserved) rather than captured at full resolution.
pub const MAX_SNAPSHOT_WIDTH: f64 = 1600.0;

/// WebKit reported an error for the snapshot.
pub const SNAPSHOT_FAILED: &str = "SNAPSHOT_FAILED";
/// WebKit reported neither an error nor an image.
pub const SNAPSHOT_EMPTY: &str = "SNAPSHOT_EMPTY";
/// The completion handler never fired within the pump budget.
pub const SCREENSHOT_TIMEOUT: &str = "SCREENSHOT_TIMEOUT";

/// The width to request from WebKit for a view `view_width` points wide:
/// `Some(cap)` only when the view is wider than the cap. Downscale only — a narrow
/// view is never upscaled (that would just inflate the payload), and a view not
/// yet laid out (width 0), a negative width or a NaN width keeps the natural size.
pub fn snapshot_width_cap(view_width: f64) -> Option<f64> {
    (view_width > MAX_SNAPSHOT_WIDTH).then_some(MAX_SNAPSHOT_WIDTH)
}

/// Classify a snapshot completion before the image is touched. An error wins even
/// when an image came with it: a snapshot WebKit flagged is not trusted.
pub fn snapshot_precheck(has_error: bool, has_image: bool) -> Result<(), &'static str> {
    if has_error {
        Err(SNAPSHOT_FAILED)
    } else if !has_image {
        Err(SNAPSHOT_EMPTY)
    } else {
        Ok(())
    }
}

/// Turn what the completion handler left in its sink into the command result:
/// the JPEG bytes base64-encoded, a failure token as `Unclassified`, and an empty
/// sink (the handler never fired) as [`SCREENSHOT_TIMEOUT`].
pub fn finish_capture(
    settled: Option<Result<Vec<u8>, &'static str>>,
) -> Result<String, NativeSurfaceError> {
    let bytes = settled
        .unwrap_or(Err(SCREENSHOT_TIMEOUT))
        .map_err(|reason| NativeSurfaceError::Unclassified(reason.to_string()))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[cfg(test)]
#[path = "screenshot_policy.test.rs"]
mod tests;
