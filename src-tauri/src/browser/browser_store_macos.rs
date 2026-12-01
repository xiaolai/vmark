//! Main-thread-only WebKit data-store ownership for browser postures.
//! The impure adapter over the pure `store_policy`
//! decision in `browser_store_policy.rs`: it maps each `StorePolicy` arm to an
//! actual `WKWebsiteDataStore` and owns the caches and the macOS-version read.
//! Every branch a device could exercise — the store arm, the store identity, the
//! 32-store cap, what forgetting a profile means — is decided upstream and
//! unit-tested there; this file is only the objc2 realization.
//!
//! - An UNNAMED AI sandbox tab uses one shared **non-persistent** store.
//! - A named AI `profile` gets its OWN isolated store (persistent 14+, else a
//!   distinct non-persistent one), so a login persists for reuse by name — the
//!   safe path for HttpOnly logins. Opening a named profile is user-approved per
//!   call (`profile_open.rs`); this module only owns the stores.
//! - **Human and AiShared** tabs get VMark's own **identified persistent** store
//!   on macOS 14+ (D6v2), isolating browsed-page storage from the
//!   app's default store; on macOS ≤ 13 they keep the default store (isolation
//!   goal not met — stated in `store_policy`). This costs existing Human-tab
//!   logins a one-time migration.
//!
//! `dataStoreForIdentifier:` is macOS 14+ (VMark's floor is 13.4 —
//! `tauri.conf.json` `minimumSystemVersion`). Below 14 a
//! named profile gets a SEPARATE non-persistent store — isolated, just not
//! persistent — NEVER the shared singleton (a pre-14 collapse into the singleton
//! would break cross-profile isolation).
//!
//! The human store's UUID is derived from a namespace (`vmark.browser.human`)
//! that no AI-profile name can produce, so a sandbox profile literally named
//! `vmark-human-browsing` can never alias the human store (see
//! `browser_store_policy.rs`).

use crate::browser::browser_store_policy::{
    has_identified_stores, human_uuid_string, named_store_slot, profile_uuid_string, store_policy,
    NamedStoreSlot, StorePolicy, MAX_NAMED_STORES,
};
use crate::browser::native_failure::NativeSurfaceError;
use crate::browser::registry::AutomationMode;
use objc2::rc::Retained;
use objc2::{AllocAnyThread, MainThreadMarker};
use objc2_foundation::{NSProcessInfo, NSRunLoop, NSString, NSUUID};
use objc2_web_kit::{WKWebViewConfiguration, WKWebsiteDataStore};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;

thread_local! {
    /// One app-lifetime non-persistent store shared by UNNAMED AI sandbox tabs.
    static AI_SANDBOX_STORE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
    /// One isolated store per profile name (persistent on macOS 14+, else a distinct
    /// non-persistent store — never the shared singleton).
    static NAMED_STORES: RefCell<HashMap<String, Retained<WKWebsiteDataStore>>> =
        RefCell::new(HashMap::new());
    /// The single identified persistent human-browsing store (macOS 14+). Long-lived
    /// like the named stores — deliberately NOT dropped by `clear()`.
    static HUMAN_STORE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
}

/// The host's macOS major version. The ONLY version read in the store layer — the
/// pure `store_policy` takes this as an argument so the decision table is testable
/// at 13/14/26 without a device.
fn current_macos_major() -> i64 {
    NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion as i64
}

/// Parse a canonical UUID string (built by the pure derivation in
/// `browser_store_policy.rs`) via the public `NSUUID` constructor.
fn ns_uuid(canonical: &str) -> Option<Retained<NSUUID>> {
    NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(canonical))
}

/// The deterministic identity of profile `name`'s persistent store.
fn uuid_for_profile(name: &str) -> Option<Retained<NSUUID>> {
    ns_uuid(&profile_uuid_string(name))
}

/// The identity of VMark's human-browsing store, namespaced apart from every
/// AI-profile identity so the sandbox boundary holds.
fn uuid_for_human() -> Option<Retained<NSUUID>> {
    ns_uuid(&human_uuid_string())
}

/// Build (or reuse) a named profile's isolated store. `persistent` comes from the
/// policy arm, not a re-read of the OS version. Enforces the 32-store cap and
/// **fails closed** with `PROFILE_STORE_LIMIT` rather than sharing the sandbox
/// store when the cap is exceeded.
fn named_store(
    name: &str,
    mtm: MainThreadMarker,
    persistent: bool,
) -> Result<Retained<WKWebsiteDataStore>, NativeSurfaceError> {
    let store = NAMED_STORES.with(|m| {
        let mut map = m.borrow_mut();
        match named_store_slot(map.contains_key(name), map.len(), MAX_NAMED_STORES) {
            NamedStoreSlot::Reuse => map.get(name).cloned(),
            // Cap reached — refuse rather than share.
            NamedStoreSlot::Refuse => None,
            NamedStoreSlot::Insert => {
                let store = build_isolated_store(name, mtm, persistent);
                map.insert(name.to_string(), store.clone());
                Some(store)
            }
        }
    });
    store.ok_or_else(|| {
        NativeSurfaceError::ProfileStoreLimit(format!(
            "named profile stores are capped at {MAX_NAMED_STORES}; refusing to share the sandbox store"
        ))
    })
}

/// A fresh isolated store: persistent identified (14+) or a distinct non-persistent
/// one. NEVER the shared singleton. `persistent` is authoritative; a UUID-parse
/// failure degrades to non-persistent (isolated, just not durable).
fn build_isolated_store(
    name: &str,
    mtm: MainThreadMarker,
    persistent: bool,
) -> Retained<WKWebsiteDataStore> {
    if persistent {
        if let Some(uuid) = uuid_for_profile(name) {
            // SAFETY: `dataStoreForIdentifier:` exists only on macOS 14+, and
            // `persistent` is true only there: it comes from the
            // `NamedPersistent` arm, which `store_policy` selects from the OS
            // version. `uuid` is a live `NSUUID`; `mtm` proves the main thread.
            return unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&uuid, mtm) };
        }
    }
    // SAFETY: a class method available on every supported macOS, taking nothing
    // but the main-thread proof `mtm`.
    unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) }
}

/// The app-lifetime shared non-persistent store for unnamed AI sandbox tabs.
fn shared_sandbox_store(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    AI_SANDBOX_STORE.with(|slot| {
        let mut slot = slot.borrow_mut();
        // SAFETY: a class method available on every supported macOS, taking
        // nothing but the main-thread proof `mtm`.
        slot.get_or_insert_with(|| unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) })
            .clone()
    })
}

/// VMark's identified persistent human-browsing store (macOS 14+). `None` only if
/// the (constructed-valid) UUID string fails to parse — the caller then leaves the
/// config default rather than dropping the human onto a non-persistent store.
fn human_store(mtm: MainThreadMarker) -> Option<Retained<WKWebsiteDataStore>> {
    HUMAN_STORE.with(|slot| {
        let mut slot = slot.borrow_mut();
        if let Some(existing) = slot.as_ref() {
            return Some(existing.clone());
        }
        let uuid = uuid_for_human()?;
        // SAFETY: `dataStoreForIdentifier:` exists only on macOS 14+, and this
        // function is reached only from the `HumanPersistent` arm, which
        // `store_policy` selects on macOS 14+ alone. `uuid` is a live `NSUUID`;
        // `mtm` proves the main thread.
        let store = unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&uuid, mtm) };
        *slot = Some(store.clone());
        Some(store)
    })
}

/// Select the data store for `mode`/`profile` on the configuration, per the pure
/// `store_policy` decision. The store is chosen before `WKWebView` construction —
/// the only safe WebKit seam.
pub(super) fn configure(
    config: &WKWebViewConfiguration,
    mtm: MainThreadMarker,
    mode: AutomationMode,
    profile: Option<&str>,
) -> Result<(), NativeSurfaceError> {
    let store = match store_policy(mode, profile, current_macos_major()) {
        // Human/AiShared on macOS ≤ 13: leave the config's default persistent store.
        StorePolicy::Default => None,
        StorePolicy::SharedSandbox => Some(shared_sandbox_store(mtm)),
        // On the impossible UUID-parse failure, leave the config default
        // (persistent) store rather than degrade the human to a non-persistent
        // one that would lose logins on every launch.
        StorePolicy::HumanPersistent => human_store(mtm),
        StorePolicy::NamedPersistent(name) => Some(named_store(&name, mtm, true)?),
        StorePolicy::NamedEphemeral(name) => Some(named_store(&name, mtm, false)?),
    };
    if let Some(store) = store {
        // SAFETY: `config` and `store` are live main-thread objects and `mtm`
        // proves this is the main thread. The setter retains the store; it takes
        // effect because no webview has been built from `config` yet.
        unsafe { config.setWebsiteDataStore(&store) };
    }
    Ok(())
}

/// Delete a named profile's persistent on-disk data and drop its cached store, so
/// "Remove profile" actually revokes the login. The
/// deletion is **confirmed**: we pump the run loop until the completion handler fires
/// and return an error on failure/timeout, so the UI never reports a profile gone
/// while its login survives on disk. Below macOS 14 the per-profile store is
/// non-persistent, so dropping the cached handle above is a complete revocation.
pub(super) fn forget_profile(name: &str, mtm: MainThreadMarker) -> Result<(), NativeSurfaceError> {
    let evict = || {
        NAMED_STORES.with(|m| {
            m.borrow_mut().remove(name);
        })
    };
    if !has_identified_stores(current_macos_major()) {
        // Non-persistent per-profile store: dropping the cached handle IS the revocation.
        evict();
        return Ok(());
    }
    let Some(uuid) = uuid_for_profile(name) else {
        return Err(NativeSurfaceError::Unclassified(
            "could not derive the profile store identity".into(),
        ));
    };
    let result: Rc<RefCell<Option<Result<(), NativeSurfaceError>>>> = Rc::new(RefCell::new(None));
    let sink = result.clone();
    let handler = block2::RcBlock::new(move |err: *mut objc2_foundation::NSError| {
        // The NSError (if any) is a generic file-system error, never a credential; we
        // record only success/failure, not its text.
        let outcome = if err.is_null() {
            Ok(())
        } else {
            Err(NativeSurfaceError::Unclassified(
                "the profile store could not be removed".into(),
            ))
        };
        *sink.borrow_mut() = Some(outcome);
    });
    // SAFETY: `removeDataStoreForIdentifier:completionHandler:` exists only on
    // macOS 14+; the version check at the top of this function returned on
    // anything older. `uuid` is a live `NSUUID`. WebKit copies the block and calls
    // it once, on the main thread — the thread that owns the `Rc` it captures.
    unsafe {
        WKWebsiteDataStore::removeDataStoreForIdentifier_completionHandler(&uuid, &handler, mtm)
    };
    let run_loop = NSRunLoop::mainRunLoop();
    super::pump_until(&run_loop, Duration::from_secs(5), 0.05, || {
        result.borrow().is_some()
    });
    let outcome = result.borrow_mut().take().unwrap_or_else(|| {
        Err(NativeSurfaceError::Unclassified(
            "timed out confirming the profile store was removed".into(),
        ))
    });
    // Evict only on CONFIRMED deletion. Evicting first let a failed or timed-out
    // removal leave a live, persistent store uncounted, so repeated failures could
    // walk past MAX_NAMED_STORES.
    if outcome.is_ok() {
        evict();
    }
    outcome
}

/// Release the shared sandbox profile after AI views are torn down or posture
/// changes. Named persistent stores and the human store are intentionally NOT
/// dropped here — they outlive a tab so a login survives for later reuse.
pub(super) fn clear() {
    AI_SANDBOX_STORE.with(|slot| *slot.borrow_mut() = None);
}
