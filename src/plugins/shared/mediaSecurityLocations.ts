/**
 * Media Security Locations — the protected-location list the media gate
 * refuses: OS credential stores at any depth, system trees at the root.
 *
 * Key decisions:
 *   - The data is `mediaSecurityDeniedLocations.json`, the SAME file the Rust
 *     grant gates embed (`src-tauri/src/fs_scope.rs`, `denied_location`), so
 *     the renderer and the backend cannot disagree about what is protected.
 *     Both sides validate it with the same rules and refuse the same shapes.
 *   - Matching is by path SEGMENT, ASCII case-insensitive (Rust folds with
 *     `to_ascii_lowercase`; a Unicode fold here would protect a different
 *     set), after folding `.` and `..` lexically: the renderer judges a path
 *     it has not resolved on disk, so a `..` climb must not slip a match.
 *   - Defense in depth, not the boundary: the asset-protocol scope already
 *     covers `$HOME`, so this stops a document from ASKING for a credential
 *     file; it cannot stop a compromised webview from fetching one.
 *
 * @coordinates-with plugins/shared/mediaSecurity.ts — isPermittedMediaFile, the caller
 * @coordinates-with src-tauri/src/fs_scope.rs — the Rust side of the same list
 * @module plugins/shared/mediaSecurityLocations
 */

import DENIED_JSON from "./mediaSecurityDeniedLocations.json";

const lower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Normalize to `/seg1/seg2/` with ASCII lowercasing and lexical `.`/`..` folding. */
function norm(path: string): string {
  const out: string[] = [];
  for (const r of path.replace(/\\/g, "/").split("/")) {
    if (r === "..") {
      // Never climb above a drive: `C:/..` is still on C:.
      if (out.length > 0 && !/^[a-z]:$/.test(out[out.length - 1])) out.pop();
    } else if (r && r !== ".") {
      out.push(lower(r));
    }
  }
  return `/${out.join("/")}/`;
}

const ROOTS = DENIED_JSON.systemRoots.map((s) => [s, norm(s)] as const);
const CREDENTIALS = DENIED_JSON.credentialDirs.map((s) => [s, norm(s)] as const);

/** The list entry that protects `path`, or null when none does. */
export function deniedMediaLocation(path: string): string | null {
  const p = norm(path);
  return (
    ROOTS.find(([, m]) => p.startsWith(m))?.[0] ??
    CREDENTIALS.find(([, m]) => p.includes(m))?.[0] ??
    null
  );
}
