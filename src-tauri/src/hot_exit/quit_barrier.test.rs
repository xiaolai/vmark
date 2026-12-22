//! Tests for `quit_barrier.rs`: the readiness barrier's decisions for one
//! quit attempt. Included via `#[path]`; pure (no AppHandle).

use super::*;

fn set(items: &[&str]) -> HashSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn answer(label: &str, proceed: bool) -> Step {
    Step::Answer {
        label: label.to_string(),
        proceed,
    }
}

fn capture(generation: u64, release: &[&str], replace: Option<&str>) -> Step {
    Step::Capture(CaptureJob {
        generation,
        release: release.iter().map(|s| s.to_string()).collect(),
        replace: replace.map(str::to_string),
    })
}

fn collecting(targets: &[&str]) -> Barrier {
    let mut b = Barrier::default();
    assert!(b.begin(&set(targets)).is_empty());
    b
}

// --- Barrier ---------------------------------------------------------------

#[test]
fn ready_with_no_quit_in_progress_is_refused() {
    let mut b = Barrier::default();
    assert_eq!(
        b.ready("main", Resolution::default()),
        vec![answer("main", false)]
    );
}

#[test]
fn first_ready_window_waits_for_the_others() {
    let mut b = collecting(&["main", "doc-1"]);
    assert!(b.ready("main", Resolution::default()).is_empty());
}

#[test]
fn last_ready_window_starts_one_capture_releasing_all() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("doc-1", Resolution::default());
    let gen = b.generation;
    assert_eq!(
        b.ready("main", Resolution::default()),
        vec![capture(gen, &["doc-1", "main"], None)]
    );
}

#[test]
fn duplicate_ready_while_capturing_waits_without_a_second_capture() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    assert!(b.ready("main", Resolution::default()).is_empty());
}

#[test]
fn finish_releases_the_job_windows_with_proceed() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("main", Resolution::default());
    b.ready("doc-1", Resolution::default());
    let gen = b.generation;
    let release = vec!["doc-1".to_string(), "main".to_string()];
    assert_eq!(
        b.finish(gen, &release),
        vec![answer("doc-1", true), answer("main", true)]
    );
}

#[test]
fn finish_of_a_cancelled_generation_answers_nobody() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    let gen = b.generation;
    b.cancel();
    assert!(b.finish(gen, &["main".to_string()]).is_empty());
}

#[test]
fn a_target_that_goes_away_no_longer_holds_the_barrier() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("main", Resolution::default());
    let gen = b.generation;
    assert_eq!(b.target_gone("doc-1"), vec![capture(gen, &["main"], None)]);
}

#[test]
fn target_gone_with_nobody_ready_starts_nothing() {
    let mut b = collecting(&["main", "doc-1"]);
    assert!(b.target_gone("doc-1").is_empty());
}

#[test]
fn a_window_back_after_capture_is_recaptured_alone() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("main", Resolution::default());
    b.ready("doc-1", Resolution::default());
    let gen = b.generation;
    b.finish(gen, &["doc-1".to_string(), "main".to_string()]);
    assert_eq!(
        b.ready("main", Resolution::default()),
        vec![capture(gen, &["main"], Some("main"))]
    );
}

#[test]
fn a_window_arriving_during_capture_is_recaptured_after_it() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    let gen = b.generation;
    assert!(b.ready("doc-1", Resolution::default()).is_empty());
    assert_eq!(
        b.finish(gen, &["main".to_string()]),
        vec![
            answer("main", true),
            capture(gen, &["doc-1"], Some("doc-1"))
        ]
    );
}

#[test]
fn cancel_refuses_every_waiting_window_and_returns_to_idle() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("main", Resolution::default());
    let (_, steps, prior) = b.cancel();
    assert_eq!(steps, vec![answer("main", false)]);
    assert!(prior.is_none(), "nothing was written, nothing to undo");
    assert_eq!(
        b.ready("doc-1", Resolution::default()),
        vec![answer("doc-1", false)]
    );
}

#[test]
fn cancel_hands_back_the_prior_files_once_a_write_began() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    let gen = b.generation;
    let inputs = b.capture_inputs(gen).expect("live generation");
    assert!(inputs.first_write);
    let prior = Prior {
        session: Some(b"old".to_vec()),
        backup: None,
    };
    assert!(b.set_prior(gen, prior.clone()));
    let (cancelled_gen, _, undo) = b.cancel();
    assert_eq!(cancelled_gen, gen);
    assert_eq!(undo, Some(prior));
    let (_, _, again) = b.cancel();
    assert!(again.is_none(), "a second cancel undoes nothing");
}

#[test]
fn rapid_cancel_then_requit_adopts_prior_and_blocks_stale_restore() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    let gen1 = b.generation;
    let p0 = Prior {
        session: Some(b"P0".to_vec()),
        backup: None,
    };
    assert!(b.set_prior(gen1, p0.clone()));
    let (cancelled_gen1, _, _) = b.cancel();
    assert_eq!(cancelled_gen1, gen1);

    // Attempt 2 begins before attempt 1's async undo task acquires capture_lock.
    assert!(b.begin(&set(&["main"])).is_empty());
    let gen2 = b.generation;
    assert_ne!(gen2, gen1);
    b.ready("main", Resolution::default());

    // Attempt 1's stale undo cannot run now that attempt 2 started, AND
    // attempt 2 adopts P0 instead of snapshotting attempt 1's dirty disk write.
    assert!(b.take_pending_restore(gen1).is_none());
    assert!(b.adopt_pending_prior(gen2));
    assert!(!b.adopt_pending_prior(gen2));
    assert!(b.take_pending_restore(gen1).is_none());
    assert!(!b.capture_inputs(gen2).expect("live gen2").first_write);

    // If attempt 2 itself cancels, attempt 2 owns restoring P0.
    let (cancelled_gen2, _, undo2) = b.cancel();
    assert_eq!(cancelled_gen2, gen2);
    assert_eq!(undo2.as_ref(), Some(&p0));
    assert!(b.take_pending_restore(gen1).is_none());
    assert_eq!(b.take_pending_restore(gen2), Some(p0));
}

#[test]
fn rapid_cancel_then_requit_cancelled_before_write_transfers_prior_to_gen2() {
    let mut b = collecting(&["main"]);
    b.ready("main", Resolution::default());
    let gen1 = b.generation;
    let p0 = Prior {
        session: Some(b"P0".to_vec()),
        backup: Some(b"B0".to_vec()),
    };
    assert!(b.set_prior(gen1, p0.clone()));
    b.cancel();

    b.begin(&set(&["main"]));
    let gen2 = b.generation;
    let (cancelled_gen2, _, undo2) = b.cancel();
    assert_eq!(cancelled_gen2, gen2);
    assert_eq!(undo2.as_ref(), Some(&p0));
    assert!(b.take_pending_restore(gen1).is_none());
    assert_eq!(b.take_pending_restore(gen2), Some(p0));
}

#[test]
fn a_stale_generation_gets_no_inputs_and_cannot_set_a_prior() {
    let mut b = collecting(&["main"]);
    let gen = b.generation;
    b.cancel();
    assert!(b.capture_inputs(gen).is_none());
    assert!(!b.set_prior(gen, Prior::default()));
}

#[test]
fn a_retry_keeps_ready_windows_and_refreshes_targets() {
    let mut b = collecting(&["main", "doc-1"]);
    b.ready("main", Resolution::default());
    let gen = b.generation;
    // The retry no longer lists doc-1 (it closed): main alone is enough.
    assert_eq!(
        b.begin(&set(&["main"])),
        vec![capture(gen, &["main"], None)]
    );
}
