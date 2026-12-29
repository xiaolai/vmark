// @vitest-environment node
// WI-2.2 — security regression tests for the terminal URL-open allowlist (G5).
// Guards the scheme allowlist + control-char rejection that stop malicious
// terminal output from launching file://, javascript:, data:, etc.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Terminal } from "@xterm/xterm";

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("@xterm/addon-web-links", () => ({
  WebLinksAddon: class {
    constructor(public handler: unknown) {}
  },
}));

import { setupWebLinks } from "./setupWebLinks";

type MouseTrackingMode = Terminal["modes"]["mouseTrackingMode"];

interface TestTerm {
  loadAddon: ReturnType<typeof vi.fn>;
  modes: { mouseTrackingMode: MouseTrackingMode };
  options: { linkHandler?: { activate: (e: unknown, uri: string) => void } };
}

function makeTerm(mouseTrackingMode: MouseTrackingMode = "none"): TestTerm {
  return { loadAddon: vi.fn(), modes: { mouseTrackingMode }, options: {} };
}

function fire(term: TestTerm, uri: string): void {
  term.options.linkHandler!.activate({}, uri);
}

/** Let the lazy plugin-import `.then` chain settle (macrotask flush). */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("setupWebLinks — URL-open security allowlist", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens http / https / mailto (normalized href)", async () => {
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    fire(term, "https://example.com");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com/"));
    fire(term, "http://example.com/path?q=1");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("http://example.com/path?q=1"));
    fire(term, "mailto:a@b.com");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("mailto:a@b.com"));
  });

  it("blocks dangerous schemes (javascript/file/data/vbscript), case-insensitively", async () => {
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    for (const uri of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "file:///etc/passwd",
      "FILE:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
    ]) {
      fire(term, uri);
    }
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("blocks URLs carrying control characters (ANSI/null smuggling)", async () => {
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    fire(term, "https://example.com/\u0000evil");
    fire(term, "https://example.com/[0m");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("blocks percent-encoded control chars (e.g. CRLF into a mailto handler)", async () => {
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    fire(term, "https://example.com/%0d%0aSet-Cookie:x");
    fire(term, "mailto:a@b.com%0aBcc:victim@evil.com");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("ignores non-URL text", async () => {
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    fire(term, "just some words, not a url");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("applies the same allowlist on the WebLinksAddon (regex) path", async () => {
    // Both routes (OSC 8 + regex-detected URLs) share openSafeUri — guard the
    // regex path too so it can't regress independently.
    const term = makeTerm();
    setupWebLinks(term as unknown as Terminal);
    const addon = term.loadAddon.mock.calls[0][0] as {
      handler: (e: unknown, uri: string) => void;
    };
    addon.handler({}, "https://example.com");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com/"));
    openUrl.mockClear();
    addon.handler({}, "javascript:alert(1)");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("setupWebLinks — mouse-tracking ownership (#1890)", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["x10", "vt200", "drag", "any"] as const)(
    "does not activate OSC 8 links while mouse tracking is %s",
    async (mode) => {
      const term = makeTerm(mode);
      setupWebLinks(term as unknown as Terminal);
      fire(term, "https://example.com");
      await settle();
      expect(openUrl).not.toHaveBeenCalled();
    },
  );

  it("still activates OSC 8 links when mouse tracking is off", async () => {
    const term = makeTerm("none");
    setupWebLinks(term as unknown as Terminal);
    fire(term, "https://example.com");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com/"));
  });

  it("does not activate regex links while mouse tracking is on", async () => {
    const term = makeTerm("any");
    setupWebLinks(term as unknown as Terminal);
    const addon = term.loadAddon.mock.calls[0][0] as {
      handler: (e: unknown, uri: string) => void;
    };
    addon.handler({}, "https://example.com");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("reads the live mouse-tracking mode on each click", async () => {
    const term = makeTerm("any");
    setupWebLinks(term as unknown as Terminal);
    fire(term, "https://example.com");
    await settle();
    expect(openUrl).not.toHaveBeenCalled();

    term.modes.mouseTrackingMode = "none";
    fire(term, "https://example.com");
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com/"));
  });
});
