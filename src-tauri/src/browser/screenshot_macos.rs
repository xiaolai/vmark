//! Native screenshot capture for the browser surface (macOS).
//!
//! Included via `#[path]` from surface_macos.rs; `super::` is that module.
//!
//! `takeSnapshot` (SPIKE-5: 14 ms on the embedded webview) captures the LIVE
//! rendered view. It reads no page JS or DOM, so — unlike `eval` — it needs no
//! isolated world and touches no page state. The resulting `NSImage` is encoded
//! NSImage → JPEG (bounded quality, to cap the base64 payload handed to the
//! model) → base64. The authoritative auth gate
//! (`commands_auth::browser_screenshot`) runs BEFORE this is ever called;
//! nothing here re-decides authorization.
//!
//! The decisions — the width cap, the failure tokens, and how a settled capture
//! becomes the result — are pure and tested in `screenshot_policy.rs`.

use crate::browser::native_failure::NativeSurfaceError;
use crate::browser::screenshot_policy::{finish_capture, snapshot_precheck, snapshot_width_cap};
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSBitmapImageRepPropertyKey, NSImage,
    NSImageCompressionFactor,
};
use objc2_foundation::{NSData, NSDictionary, NSError, NSNumber, NSRunLoop};
use objc2_web_kit::WKSnapshotConfiguration;
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;
use tauri::AppHandle;

/// JPEG quality for captures — kept below 1.0 as one of the two payload bounds.
const JPEG_QUALITY: f64 = 0.7;

/// Encoded JPEG bytes, or a stable reason token. Shared between the async
/// completion handler and the pumping caller.
type CaptureResult = Result<Vec<u8>, &'static str>;

/// Capture the tab's current rendering as a base64-encoded JPEG.
///
/// The capture is asynchronous (a completion handler), so the run loop is pumped
/// until it fires, exactly as `eval_js` does. A tab whose native view is gone is
/// the typed `NoWebview`; a snapshot that fails, times out or produces no image is
/// an `Unclassified` failure carrying its stable reason token rather than a panic.
pub fn screenshot(app: &AppHandle, tab_id: String) -> Result<String, NativeSurfaceError> {
    super::on_main(app, move |mtm| {
        let webview = super::webview_for(&tab_id)?;

        let out: Rc<RefCell<Option<CaptureResult>>> = Rc::new(RefCell::new(None));
        let sink = out.clone();
        let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            *sink.borrow_mut() = Some(encode_snapshot(image, error));
        });
        // Cap the captured width so the payload is bounded before it is ever
        // allocated/base64-expanded (WebKit scales the whole view to this width,
        // aspect preserved). Downscale only — `snapshot_width_cap` decides.
        // SAFETY: `new` on a main-thread-only class; `mtm` proves the main thread.
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        if let Some(cap) = snapshot_width_cap(webview.frame().size.width) {
            let width = NSNumber::numberWithDouble(cap);
            // SAFETY: a property write on the configuration just created, with a
            // live, positive `NSNumber` (the cap, a constant above zero — pinned
            // by `screenshot_policy.test.rs`).
            unsafe { config.setSnapshotWidth(Some(&width)) };
        }
        // SAFETY: `webview` and `config` are live. WebKit copies the block and
        // calls it once, on the main thread — the thread that owns the `Rc` it
        // captures — with pointers `encode_snapshot` null-checks before use.
        unsafe { webview.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler) };

        let run_loop = NSRunLoop::mainRunLoop();
        super::pump_until(&run_loop, Duration::from_secs(10), 0.02, || {
            out.borrow().is_some()
        });

        let settled = out.borrow_mut().take();
        finish_capture(settled)
    })
}

/// Convert the snapshot `NSImage` to bounded-quality JPEG bytes, or a stable
/// reason token. Runs inside the completion handler on the main thread. The
/// block does not own the image, so it is borrowed, never released here.
fn encode_snapshot(image: *mut NSImage, error: *mut NSError) -> CaptureResult {
    snapshot_precheck(!error.is_null(), !image.is_null())?;
    // SAFETY: non-null (checked above), and WebKit keeps the image alive for the
    // duration of the completion handler; `image` is not kept past this call.
    let image: &NSImage = unsafe { &*image };
    let tiff = image.TIFFRepresentation().ok_or("SNAPSHOT_NO_TIFF")?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("SNAPSHOT_NO_BITMAP")?;

    // JPEG with an explicit compression factor: { NSImageCompressionFactor: 0.7 }.
    let factor: Retained<NSNumber> = NSNumber::numberWithDouble(JPEG_QUALITY);
    // SAFETY: an AppKit constant, initialized when the framework loads and never
    // written again.
    let key: &NSBitmapImageRepPropertyKey = unsafe { NSImageCompressionFactor };
    let value: &AnyObject = factor.as_ref();
    let props: Retained<NSDictionary<NSBitmapImageRepPropertyKey, AnyObject>> =
        NSDictionary::from_slices(&[key], &[value]);

    // SAFETY: `props` maps `NSImageCompressionFactor` to an `NSNumber`, the value
    // type AppKit documents for that key; `rep` is the live bitmap built above.
    let jpeg: Retained<NSData> =
        unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props) }
            .ok_or("SNAPSHOT_ENCODE_FAILED")?;
    Ok(jpeg.to_vec())
}
