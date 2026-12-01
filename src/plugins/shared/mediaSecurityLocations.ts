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

/** One list entry: its spelling in the file, and its lowercased segments. */
interface DeniedEntry {
  readonly spec: string;
  readonly segments: readonly string[];
}

/** `credentialDirs` match at any depth; `systemRoots` only at the root. */
export interface DeniedLocations {
  readonly credentialDirs: readonly DeniedEntry[];
  readonly systemRoots: readonly DeniedEntry[];
}

const FILE = "mediaSecurityDeniedLocations.json";
const KINDS = ["credentialDirs", "systemRoots"] as const;

function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** `spec` → its entry, or null when it is not a well-formed entry of its kind. */
function deniedEntry(spec: string, absolute: boolean): DeniedEntry | null {
  const isAbsolute = spec.startsWith("/") || /^[A-Za-z]:\//.test(spec);
  if (absolute !== isAbsolute || spec.includes("\\")) return null;
  const segments = spec.split("/").filter((s) => s !== "").map(asciiLower);
  const wellFormed =
    segments.length > 0 &&
    segments.every((s) => s !== "." && s !== "..") &&
    (absolute || !segments[0].endsWith(":"));
  return wellFormed ? { spec, segments } : null;
}

/**
 * Parse and validate the list, throwing by name on anything but exactly the
 * two non-empty lists of distinct entries: credential dirs relative, system
 * roots absolute (`/x` or `C:/x`), no `.`/`..` segments.
 */
export function parseDeniedLocations(data: unknown): DeniedLocations {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${FILE} must be an object of credentialDirs/systemRoots`);
  }
  const object = data as Record<string, unknown>;
  const extra = Object.keys(object).find((k) => !(KINDS as readonly string[]).includes(k));
  if (extra !== undefined) throw new Error(`${FILE}: unknown kind ${JSON.stringify(extra)}`);
  const [credentialDirs, systemRoots] = KINDS.map((kind) => {
    const list = object[kind];
    if (!Array.isArray(list)) throw new Error(`${FILE}: "${kind}" must be a list`);
    if (list.length === 0) throw new Error(`${FILE}: "${kind}" is empty`);
    const entries: DeniedEntry[] = [];
    for (const item of list) {
      if (typeof item !== "string") {
        throw new Error(`${FILE}: "${kind}" holds ${JSON.stringify(item)}, not a string`);
      }
      const entry = deniedEntry(item, kind === "systemRoots");
      if (!entry) throw new Error(`${FILE}: "${kind}" holds a malformed entry ${JSON.stringify(item)}`);
      if (entries.some((e) => e.segments.join("/") === entry.segments.join("/"))) {
        throw new Error(`${FILE}: ${JSON.stringify(item)} is named twice`);
      }
      entries.push(entry);
    }
    return entries;
  });
  return { credentialDirs, systemRoots };
}

const DENIED = parseDeniedLocations(DENIED_JSON);

/** Lowercased segments of a path: `\` is `/`, a drive is `c:`, `.`/`..` fold. */
function pathSegments(path: string): string[] {
  const out: string[] = [];
  for (const raw of path.replace(/\\/g, "/").split("/")) {
    if (raw === "" || raw === ".") continue;
    if (raw === "..") {
      // Never climb above a drive: `C:/..` is still on C:.
      if (out.length > 0 && !/^[a-z]:$/.test(out[out.length - 1])) out.pop();
      continue;
    }
    out.push(asciiLower(raw));
  }
  return out;
}

function startsWith(segments: readonly string[], prefix: readonly string[], at: number): boolean {
  return prefix.every((p, i) => segments[at + i] === p);
}

/** The list entry that protects `path`, or null when none does. */
export function deniedMediaLocation(path: string): string | null {
  const segments = pathSegments(path);
  const root = DENIED.systemRoots.find((e) => startsWith(segments, e.segments, 0));
  if (root) return root.spec;
  const credential = DENIED.credentialDirs.find((e) => {
    for (let at = 0; at + e.segments.length <= segments.length; at++) {
      if (startsWith(segments, e.segments, at)) return true;
    }
    return false;
  });
  return credential ? credential.spec : null;
}
