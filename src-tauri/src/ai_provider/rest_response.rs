//! Response-body reading for the REST AI providers.
//!
//! Split from `rest_providers.rs`, which SENDS requests and forwards the
//! parsed response. This module owns the bounded response-body read shared
//! by every REST provider.
//!
//! @coordinates-with ai_provider/rest_providers.rs — sends requests and parses responses
//! @coordinates-with ai_provider/rest_request.rs — builds the requests

/// Cap on REST response body size before JSON parse. Mirrors the runner-side
/// 5 MB output cap so a runaway provider can't OOM the process by returning
/// a multi-GB body that gets fully buffered + parsed before the post-parse
/// limit is checked. Aligns with `MAX_COLLECT_BYTES` in `ai_provider/mod.rs`.
const MAX_REST_BODY_BYTES: usize = 5 * 1024 * 1024;

/// Read a response body with a hard byte cap. Returns Err if the body
/// exceeds the cap before fully reading. Uses byte-level reading rather than
/// `resp.json()` so we can short-circuit on size.
pub(super) async fn read_body_capped(mut resp: reqwest::Response) -> Result<Vec<u8>, String> {
    let mut buf: Vec<u8> = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if buf.len().saturating_add(chunk.len()) > MAX_REST_BODY_BYTES {
                    return Err(format!(
                        "Response body exceeded {} MB cap",
                        MAX_REST_BODY_BYTES / (1024 * 1024)
                    ));
                }
                buf.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(buf),
            Err(e) => return Err(format!("Failed to read response body: {}", e)),
        }
    }
}
