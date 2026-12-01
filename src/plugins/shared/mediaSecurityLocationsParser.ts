/**
 * Schema parser for `mediaSecurityDeniedLocations.json`.
 *
 * Kept separate from `mediaSecurityLocations.ts` so the verbose schema-error
 * diagnostics run in unit tests without inflating the runtime `popupComponents`
 * bundle.
 *
 * @coordinates-with plugins/shared/mediaSecurityLocations.ts — runtime matcher
 * @module plugins/shared/mediaSecurityLocationsParser
 */

/** One list entry: its spelling in the file, and its lowercased segments. */
interface DeniedEntry {
  readonly spec: string;
  readonly segments: readonly string[];
}

/** `credentialDirs` match at any depth; `systemRoots` only at the root. */
interface DeniedLocations {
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
