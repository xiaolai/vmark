// @vitest-environment node
/**
 * Tests for the protected-location list shared with the Rust grant gates
 * (`src-tauri/src/fs_scope.rs`, `denied_location`). Both sides read
 * `mediaSecurityDeniedLocations.json`, and both refuse the same malformed
 * shapes, so the cases here mirror `fs_scope.test.rs`.
 */
import { describe, expect, it } from "vitest";
import DENIED_JSON from "./mediaSecurityDeniedLocations.json";
import { deniedMediaLocation } from "./mediaSecurityLocations";

interface DeniedEntry {
  readonly spec: string;
  readonly segments: readonly string[];
}

const FILE = "mediaSecurityDeniedLocations.json";
const KINDS = ["credentialDirs", "systemRoots"] as const;
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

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

function parseDeniedLocations(data: unknown) {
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

describe("deniedMediaLocation", () => {
  it.each([
    "/Users/me/.ssh/id_rsa",
    "/home/me/.aws/credentials",
    "/Users/me/.config/gcloud/creds.json",
    "/Users/me/Library/Keychains/login.keychain-db",
    "/Volumes/backup/Users/me/.gnupg/pubring.kbx",
    "/Users/me/.SSH/config",
    "C:\\Users\\me\\.ssh\\id_rsa",
  ])("denies a credential directory at any depth: %s", (path) => {
    expect(deniedMediaLocation(path)).not.toBeNull();
  });

  it.each([
    "/etc/passwd",
    "/private/etc/hosts",
    "/System/Library/x.png",
    "/proc/self/environ",
    "/dev/null",
    "C:\\Windows\\System32\\config\\SAM",
    "c:/windows/a.png",
  ])("denies a system tree at the root: %s", (path) => {
    expect(deniedMediaLocation(path)).not.toBeNull();
  });

  it.each([
    "/Users/me/notes/a.png",
    "/Users/me/etc/a.png",
    "/Users/me/dev/a.png",
    "/Users/me/.sshkeys/a.png",
    "/Users/me/ssh/a.png",
    "/Users/me/Library/Mobile Documents/a.png",
    "/Users/me/.config/other/a.png",
    "/etcetera/a.png",
    "D:\\Windows\\a.png",
    "/",
    "",
  ])("leaves an ordinary or lookalike path alone: %s", (path) => {
    expect(deniedMediaLocation(path)).toBeNull();
  });

  it("folds `.` and `..` lexically before matching", () => {
    expect(deniedMediaLocation("/Users/me/docs/../.ssh/key.png")).toBe(".ssh");
    expect(deniedMediaLocation("/Users/me/./.aws/x.png")).toBe(".aws");
    expect(deniedMediaLocation("/tmp/../etc/passwd")).toBe("/etc");
    expect(deniedMediaLocation("/etc/../Users/me/a.png")).toBeNull();
    expect(deniedMediaLocation("/../../etc/passwd")).toBe("/etc");
  });

  it("names the entry that denied the path", () => {
    expect(deniedMediaLocation("/Users/me/.config/gcloud/x")).toBe(".config/gcloud");
    expect(deniedMediaLocation("C:/Windows/x")).toBe("C:/Windows");
  });

  it("folds case in ASCII only, as the Rust side does", () => {
    // U+212A KELVIN SIGN lowercases to "k" under Unicode rules; Rust's
    // `to_ascii_lowercase` leaves it alone, and so must this side.
    expect(deniedMediaLocation("/Users/me/.\u212Aube/config.png")).toBeNull();
    expect(deniedMediaLocation("/Users/me/.KUBE/config.png")).toBe(".kube");
  });
});

describe("parseDeniedLocations", () => {
  it("accepts the shipped list and keeps its core entries", () => {
    const parsed = parseDeniedLocations(DENIED_JSON);
    for (const entry of [".ssh", ".gnupg", ".aws", "Library/Keychains"]) {
      expect(parsed.credentialDirs.map((e) => e.spec)).toContain(entry);
    }
    for (const entry of ["/etc", "/private/etc", "C:/Windows"]) {
      expect(parsed.systemRoots.map((e) => e.spec)).toContain(entry);
    }
  });

  it.each([
    [[], "object"],
    [{ credentialDirs: [".ssh"] }, '"systemRoots"'],
    [{ credentialDirs: [".ssh"], systemRoots: ["/etc"], x: [] }, '"x"'],
    [{ credentialDirs: [], systemRoots: ["/etc"] }, "empty"],
    [{ credentialDirs: ["/abs"], systemRoots: ["/etc"] }, "/abs"],
    [{ credentialDirs: [".ssh"], systemRoots: ["etc"] }, "etc"],
    [{ credentialDirs: ["a/../b"], systemRoots: ["/etc"] }, "a/../b"],
    [{ credentialDirs: [".ssh", ".SSH"], systemRoots: ["/etc"] }, "twice"],
    [{ credentialDirs: [1], systemRoots: ["/etc"] }, "1"],
  ] as const)("refuses %j, naming %s", (data, why) => {
    expect(() => parseDeniedLocations(data)).toThrow(why);
  });
});
