/**
 * Purpose: the terminal a code block's "run" button pastes a shell block
 * into.
 *
 * Which fence languages count as shell, and how a block reaches a terminal
 * session (create or reuse one, reveal the panel, paste without executing),
 * is the app's terminal service (`services/terminal/runInTerminal.ts`), which
 * reads the app's terminal stores. The code-block node view asks this seam
 * instead, and the host binds the real terminal at startup.
 *
 * Defaults: NO language runs, and a run resolves not-ok. A plugin lifted out
 * of this repo has no terminal, so it shows no run button at all — the honest
 * state, rather than a button that always fails.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @module plugins/shared/hostTerminal
 */

/** What delivering a block to the terminal came to. */
interface HostTerminalRunResult {
  ok: boolean;
}

/** The terminal a plugin can paste a shell block into. */
export interface HostTerminal {
  /** Whether a fence in `language` can be run (pasted into the terminal). */
  runsLanguage: (language: string | null | undefined) => boolean;
  /**
   * Paste `source` (a `language` fence) into the terminal — NEVER executed.
   * Resolves once delivery succeeded or provably failed.
   */
  run: (source: string, language: string) => Promise<HostTerminalRunResult>;
}

/** No terminal — nothing runs. */
const DEFAULTS: HostTerminal = {
  runsLanguage: () => false,
  run: async () => ({ ok: false }),
};

let bound: HostTerminal = DEFAULTS;

/** Bind the host's terminal. Called once, at app startup. */
export function bindHostTerminal(terminal: Partial<HostTerminal>): void {
  bound = { ...DEFAULTS, ...terminal };
}

/** Restore defaults. Tests only. */
export function resetHostTerminal(): void {
  bound = DEFAULTS;
}

/** The bound terminal, read through accessors so it is never captured stale. */
export const hostTerminal: HostTerminal = {
  runsLanguage: (language) => bound.runsLanguage(language),
  run: (source, language) => bound.run(source, language),
};
