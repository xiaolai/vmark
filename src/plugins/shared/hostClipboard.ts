/**
 * Purpose: the clipboard reads a plugin's editing actions make through the
 * host — the URL a link action offers to apply, and the image path an
 * insert-image action offers to insert.
 *
 * Reading the system clipboard is a platform call (Tauri's clipboard plugin
 * inside VMark) plus the app's rules for what counts as a URL or an image
 * path (`services/editor/clipboardUrl.ts`,
 * `services/media/clipboardImagePath.ts`). A toolbar adapter importing those
 * services is coupled to the app, so it reads through this seam and the host
 * binds the real readers at startup.
 *
 * The default reads NOTHING (null): a plugin lifted out of this repo has no
 * clipboard access, and "nothing there" is the answer every caller already
 * handles.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @module plugins/shared/hostClipboard
 */

import type { ImagePathResult } from "@/utils/imagePathDetection";

/** An image path read off the clipboard, with what the host checked about it. */
interface ClipboardImagePath extends ImagePathResult {
  /** Whether a local path was confirmed to exist. */
  validated: boolean;
  /** The absolute path a home-relative path expanded to, or null. */
  resolvedPath: string | null;
}

/** What a plugin can read from the host's clipboard. */
export interface HostClipboard {
  /** A URL on the clipboard, or null when there is none. */
  readUrl: () => Promise<string | null>;
  /** An image path or URL on the clipboard, or null when there is none. */
  readImagePath: () => Promise<ClipboardImagePath | null>;
}

/** No clipboard — nothing to offer. */
const DEFAULTS: HostClipboard = {
  readUrl: async () => null,
  readImagePath: async () => null,
};

let bound: HostClipboard = DEFAULTS;

/** Bind the host's clipboard reader. Called once, at app startup. */
export function bindHostClipboard(clipboard: Partial<HostClipboard>): void {
  bound = { ...DEFAULTS, ...clipboard };
}

/** Restore defaults. Tests only. */
export function resetHostClipboard(): void {
  bound = DEFAULTS;
}

/** The bound reader, read through an accessor so it is never captured stale. */
export const hostClipboard: HostClipboard = {
  readUrl: () => bound.readUrl(),
  readImagePath: () => bound.readImagePath(),
};
