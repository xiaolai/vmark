//! # Quit barrier — who is ready for the quit capture
//!
//! Purpose: the pure state machine behind `quit_capture.rs`. It records which
//! quit target windows have resolved their unsaved documents, decides when
//! the one session capture runs, which windows it releases, which window that
//! came back late is recaptured alone, and what a cancelled quit must undo.
//!
//! Key decisions:
//!   - No I/O and no AppHandle: every decision is a returned [`Step`], so the
//!     whole protocol is unit-tested without a running app.
//!   - Each quit attempt is a generation. A capture job carries the generation
//!     it was started for, and a job from a cancelled attempt can neither read
//!     inputs, record a write, nor answer anyone.
//!
//! @coordinates-with src-tauri/src/hot_exit/quit_capture.rs — runs the steps

use super::session::SessionData;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

/// What a window decided about its unsaved documents during the close.
#[derive(Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    #[serde(default)]
    pub discarded_tab_ids: Vec<String>,
    /// Tabs saved during the close, with the text that was saved.
    #[serde(default)]
    pub settled: Vec<SettledTab>,
}

#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SettledTab {
    pub tab_id: String,
    pub content: String,
}

/// The session file and its backup as they were before this attempt wrote.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Prior {
    pub session: Option<Vec<u8>>,
    pub backup: Option<Vec<u8>>,
}

/// Capture now, then release `release`; `replace` recaptures that one window.
#[derive(Debug, Clone, PartialEq)]
pub struct CaptureJob {
    pub generation: u64,
    pub release: Vec<String>,
    pub replace: Option<String>,
}

/// What the barrier asks its caller to do.
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Answer { label: String, proceed: bool },
    Capture(CaptureJob),
}

/// What a capture job reads, under the capture lock, before it writes.
pub struct CaptureInputs {
    pub base: Option<SessionData>,
    pub resolutions: HashMap<String, Resolution>,
    pub first_write: bool,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum Phase {
    #[default]
    Idle,
    Collecting,
    Capturing,
    Captured,
}

/// The readiness barrier for one quit attempt — pure state, no I/O.
#[derive(Default)]
pub struct Barrier {
    generation: u64,
    phase: Phase,
    targets: HashSet<String>,
    /// Windows parked at the barrier, waiting for an answer.
    waiting: HashSet<String>,
    /// Waiting windows a capture job in flight will answer.
    scheduled: HashSet<String>,
    resolutions: HashMap<String, Resolution>,
    prior: Option<Prior>,
    /// Cancelled attempt's un-reverted prior snapshot, paired with the
    /// generation permitted to restore it. Preserved across `begin()` so a
    /// rapid re-quit adopts it instead of snapshotting the cancelled write.
    pending_prior: Option<(u64, Prior)>,
    written: Option<SessionData>,
}

fn answer(label: &str, proceed: bool) -> Step {
    let label = label.to_string();
    Step::Answer { label, proceed }
}

impl Barrier {
    /// Open the barrier for `targets`; a retry of a live attempt keeps who is ready.
    pub fn begin(&mut self, targets: &HashSet<String>) -> Vec<Step> {
        if self.phase == Phase::Idle {
            let generation = self.generation + 1;
            let pending_prior = self.pending_prior.take();
            *self = Barrier {
                generation,
                phase: Phase::Collecting,
                pending_prior,
                ..Barrier::default()
            };
        }
        self.targets = targets.clone();
        self.check_ready()
    }

    pub fn ready(&mut self, label: &str, resolution: Resolution) -> Vec<Step> {
        if self.phase == Phase::Idle {
            return vec![answer(label, false)];
        }
        self.resolutions.insert(label.to_string(), resolution);
        self.targets.insert(label.to_string());
        if !self.waiting.insert(label.to_string()) {
            return Vec::new();
        }
        match self.phase {
            Phase::Collecting => self.check_ready(),
            Phase::Captured => vec![self.recapture(label)],
            // Recaptured once the capture in flight finishes.
            Phase::Capturing | Phase::Idle => Vec::new(),
        }
    }

    pub fn target_gone(&mut self, label: &str) -> Vec<Step> {
        self.targets.remove(label);
        self.waiting.remove(label);
        self.scheduled.remove(label);
        self.check_ready()
    }

    pub fn capture_inputs(&self, generation: u64) -> Option<CaptureInputs> {
        self.live(generation).then(|| CaptureInputs {
            base: self.written.clone(),
            resolutions: self.resolutions.clone(),
            first_write: self.prior.is_none(),
        })
    }

    /// Keep the disk's prior state for a cancel to restore; false once cancelled.
    pub fn set_prior(&mut self, generation: u64, prior: Prior) -> bool {
        if !self.live(generation) {
            return false;
        }
        self.prior.get_or_insert(prior);
        true
    }

    pub fn record_write(&mut self, generation: u64, session: SessionData) {
        if self.live(generation) {
            self.written = Some(session);
        }
    }

    /// A job ended: answer its windows, and recapture any that arrived meanwhile.
    pub fn finish(&mut self, generation: u64, release: &[String]) -> Vec<Step> {
        if !self.live(generation) {
            return Vec::new();
        }
        self.phase = Phase::Captured;
        let mut steps = Vec::new();
        for label in release {
            self.scheduled.remove(label);
            if self.waiting.remove(label) {
                steps.push(answer(label, true));
            }
        }
        let mut late: Vec<String> = self.waiting.difference(&self.scheduled).cloned().collect();
        late.sort();
        steps.extend(late.iter().map(|label| self.recapture(label)));
        steps
    }

    /// Adopt a cancelled attempt's un-reverted prior snapshot as this attempt's
    /// `prior` so it never snapshots the cancelled attempt's dirty disk write.
    pub fn adopt_pending_prior(&mut self, generation: u64) -> bool {
        if !self.live(generation) || self.prior.is_some() {
            return false;
        }
        if let Some((_, prior)) = self.pending_prior.take() {
            self.prior = Some(prior);
            return true;
        }
        false
    }

    /// Take the pending restore snapshot iff no newer attempt has started and
    /// `cancelled_generation` still owns it.
    pub fn take_pending_restore(&mut self, cancelled_generation: u64) -> Option<Prior> {
        if self.generation != cancelled_generation {
            return None;
        }
        let matches = self
            .pending_prior
            .as_ref()
            .is_some_and(|(gen, _)| *gen == cancelled_generation);
        matches
            .then(|| self.pending_prior.take().map(|(_, prior)| prior))
            .flatten()
    }

    /// Refuse every waiting window and hand back the generation + prior to undo.
    pub fn cancel(&mut self) -> (u64, Vec<Step>, Option<Prior>) {
        if self.phase == Phase::Idle {
            return (self.generation, Vec::new(), None);
        }
        let mut labels: Vec<String> = self.waiting.drain().collect();
        labels.sort();
        let prior = self
            .prior
            .take()
            .or_else(|| self.pending_prior.take().map(|(_, p)| p));
        let generation = self.generation;
        let pending_prior = prior.clone().map(|p| (generation, p));
        *self = Barrier {
            generation,
            pending_prior,
            ..Barrier::default()
        };
        (
            generation,
            labels.iter().map(|label| answer(label, false)).collect(),
            prior,
        )
    }

    fn live(&self, generation: u64) -> bool {
        self.phase != Phase::Idle && self.generation == generation
    }

    fn check_ready(&mut self) -> Vec<Step> {
        let all_ready = !self.targets.is_empty() && self.targets.is_subset(&self.waiting);
        if self.phase != Phase::Collecting || !all_ready {
            return Vec::new();
        }
        self.phase = Phase::Capturing;
        let mut release: Vec<String> = self.waiting.iter().cloned().collect();
        release.sort();
        self.scheduled.extend(release.iter().cloned());
        vec![Step::Capture(CaptureJob {
            generation: self.generation,
            release,
            replace: None,
        })]
    }

    fn recapture(&mut self, label: &str) -> Step {
        self.scheduled.insert(label.to_string());
        let release = vec![label.to_string()];
        let replace = Some(label.to_string());
        Step::Capture(CaptureJob {
            generation: self.generation,
            release,
            replace,
        })
    }
}

#[cfg(test)]
#[path = "quit_barrier.test.rs"]
mod tests;
