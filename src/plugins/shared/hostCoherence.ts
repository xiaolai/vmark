/**
 * Purpose: the provenance ledger a plugin reports an applied AI edit to.
 *
 * When the user accepts an AI suggestion, the app's coherence kernel records
 * which revision the AI edited and why (`services/coherence/captureFunnel.ts`).
 * That capture reads the document and workspace stores, so the suggestion
 * plugin reports the edit through this seam and the host binds the real
 * capture at startup.
 *
 * The default records NOTHING: a plugin lifted out of this repo has no
 * ledger, and the capture is fire-and-forget at every call site.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @module plugins/shared/hostCoherence
 */

/** One AI edit, as the plugin saw it applied. */
interface AiEditReport {
  /** The tab whose document the edit changed. */
  tabId: string;
  /** What kind of AI action made the edit (e.g. "ai-suggestion"). */
  intentKind: string;
  /** A short human-readable account of the edit. */
  summary: string;
  /** The buffer had unsaved human edits when the AI ran — read BEFORE the apply. */
  bufferWasDirty: boolean;
}

/** Where a plugin reports what the AI changed. */
export interface HostCoherence {
  /** Record an applied AI edit. Snapshots at the call; rejections reach the caller. */
  captureAiEdit: (report: AiEditReport) => Promise<void>;
}

/** No ledger — nothing is recorded. */
const DEFAULTS: HostCoherence = {
  captureAiEdit: async () => {},
};

let bound: HostCoherence = DEFAULTS;

/** Bind the host's ledger. Called once, at app startup. */
export function bindHostCoherence(coherence: Partial<HostCoherence>): void {
  bound = { ...DEFAULTS, ...coherence };
}

/** Restore defaults. Tests only. */
export function resetHostCoherence(): void {
  bound = DEFAULTS;
}

/** The bound ledger, read through an accessor so it is never captured stale. */
export const hostCoherence: HostCoherence = {
  captureAiEdit: (report) => bound.captureAiEdit(report),
};
