// @vitest-environment node
// WI-2.3 — tests for the file-link → editor-jump wiring (G5).
// Verifies that clicking a detected path opens a tab, seeds the doc, and
// carries the :line nav; plus the oversized-file and stat-failure guards. The
// real link provider detects the path in a terminal line; link *detection*
// edge cases are covered by fileLinkProvider.test.ts.
//
// Uses the real tab/document/settings stores so the read-only default and the
// F10 override are observed through the document the user actually edits; only
// the filesystem, window label and navigation bridge are mocked.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fileBytes } from "@/test/fileBytes";
import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";

const h = vi.hoisted(() => ({
  stat: vi.fn(async (_p: string) => ({ size: 1024 })),
  readTextFile: vi.fn(async (_p: string) => "file contents"),
  setPendingContentSearchNav: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  stat: h.stat,
  readFile: (path: string) => fileBytes(h.readTextFile(path)),
}));
vi.mock("@/services/persistence/workspaceStorage", () => ({
  getCurrentWindowLabel: () => "main",
}));
vi.mock("@/services/navigation/contentSearchNavigation", () => ({
  setPendingContentSearchNav: h.setPendingContentSearchNav,
}));

import { rebootstrapFormats } from "@/lib/formats/registryBootstrap";
import { useDocumentStore } from "@/stores/documentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTabStore } from "@/stores/tabStore";
import { setupFileLinks } from "./setupFileLinks";

const W = "main";

/** A terminal whose single buffer line is `text`; it records the provider. */
function makeTerm(text: string) {
  const providers: ILinkProvider[] = [];
  const term = {
    registerLinkProvider: vi.fn((p: ILinkProvider) => providers.push(p)),
    writeln: vi.fn(),
    buffer: { active: { getLine: () => ({ translateToString: () => text }) } },
  } as unknown as Terminal;
  return { term, providers };
}

/** Click the first link the registered provider detects in the line. */
function clickFirstLink(providers: ILinkProvider[]) {
  expect(providers).toHaveLength(1);
  let links: ILink[] | undefined;
  providers[0].provideLinks(1, (l) => {
    links = l;
  });
  expect(links?.length).toBeGreaterThan(0);
  links![0].activate({} as MouseEvent, links![0].text);
}

/** The tab a path opened into, once the click's async read has landed. */
async function expectTabAt(path: string) {
  await vi.waitFor(() =>
    expect(useTabStore.getState().findTabByPath(W, path)).not.toBeNull(),
  );
  return useTabStore.getState().findTabByPath(W, path)!;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.stat.mockResolvedValue({ size: 1024 });
  h.readTextFile.mockResolvedValue("file contents");
  rebootstrapFormats();
  useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", false);
  useTabStore.getState().removeWindow(W);
  for (const id of Object.keys(useDocumentStore.getState().documents)) {
    useDocumentStore.getState().removeDocument(id);
  }
});

describe("setupFileLinks — activate wiring", () => {
  it("opens a tab, seeds the document, and carries the :line nav", async () => {
    const { term, providers } = makeTerm("error at /work/src/main.ts:42:7");
    setupFileLinks(term);

    clickFirstLink(providers);
    const tab = await expectTabAt("/work/src/main.ts");
    await vi.waitFor(() =>
      expect(h.setPendingContentSearchNav).toHaveBeenCalledWith(tab.id, 42, ""),
    );
    expect(useDocumentStore.getState().getDocument(tab.id)?.content).toBe("file contents");
    expect(useDocumentStore.getState().getDocument(tab.id)?.filePath).toBe("/work/src/main.ts");
  });

  it("does not set nav when no line / line 0 is parsed", async () => {
    const noLine = makeTerm("see /work/src/main.ts");
    setupFileLinks(noLine.term);
    clickFirstLink(noLine.providers);
    await expectTabAt("/work/src/main.ts");
    expect(h.setPendingContentSearchNav).not.toHaveBeenCalled();

    vi.clearAllMocks();
    const lineZero = makeTerm("see /work/src/main.ts:0");
    setupFileLinks(lineZero.term);
    clickFirstLink(lineZero.providers);
    // Wait until the second click has passed its stat probe, then assert that
    // `:0` carried no navigation.
    await vi.waitFor(() => expect(h.stat).toHaveBeenCalled());
    expect(h.setPendingContentSearchNav).not.toHaveBeenCalled();
    expect(useTabStore.getState().findTabByPath(W, "/work/src/main.ts")).not.toBeNull();
  });

  it("refuses files over the 10MB cap (no read, no tab, warns)", async () => {
    h.stat.mockResolvedValue({ size: 11 * 1024 * 1024 });
    const { term, providers } = makeTerm("wrote /work/huge.log:1");
    setupFileLinks(term);
    clickFirstLink(providers);
    await vi.waitFor(() =>
      expect(term.writeln).toHaveBeenCalledWith(expect.stringContaining("File too large")),
    );
    expect(h.readTextFile).not.toHaveBeenCalled();
    expect(useTabStore.getState().findTabByPath(W, "/work/huge.log")).toBeNull();
  });

  it("surfaces a stat failure into the terminal and opens nothing", async () => {
    h.stat.mockRejectedValue(new Error("permission denied"));
    const { term, providers } = makeTerm("open /work/secret.key:1");
    setupFileLinks(term);
    clickFirstLink(providers);
    await vi.waitFor(() =>
      expect(term.writeln).toHaveBeenCalledWith(expect.stringContaining("Cannot open file")),
    );
    expect(useTabStore.getState().findTabByPath(W, "/work/secret.key")).toBeNull();
  });
});

/** A read that resolves only when the test says so. */
function deferredRead() {
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("setupFileLinks — concurrent clicks", () => {
  it("does not undo an F10 unlock or discard an edit when a late read lands after the tab exists", async () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    const first = deferredRead();
    const second = deferredRead();
    h.readTextFile
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const { term, providers } = makeTerm("notes /work/notes.md:7");
    setupFileLinks(term);

    // Two rapid clicks: both pass the pre-read "is it open?" check before
    // either read resolves, so both read the file from disk. Let each click's
    // stat probe land (and its read start) before the next click.
    clickFirstLink(providers);
    await vi.waitFor(() => expect(h.readTextFile).toHaveBeenCalledTimes(1));
    clickFirstLink(providers);
    await vi.waitFor(() => expect(h.readTextFile).toHaveBeenCalledTimes(2));

    // The first read lands, creating the tab and applying the read-only default.
    first.resolve("# Notes");
    const tab = await expectTabAt("/work/notes.md");
    await vi.waitFor(() => expect(useDocumentStore.getState().isReadOnly(tab.id)).toBe(true));

    // The user unlocks the tab (F10) and edits it.
    useDocumentStore.getState().setReadOnly(tab.id, false);
    useDocumentStore.getState().setEditorContent(tab.id, "# Edited");
    const ingest = vi.spyOn(useDocumentStore.getState(), "ingestExternalContent");
    const documentId = useDocumentStore.getState().getDocument(tab.id)!.documentId;
    h.setPendingContentSearchNav.mockClear();

    // The second read resolves late. Its tab now exists, so it must activate
    // the tab and carry the nav — never re-ingest disk text or re-apply the
    // read-only default.
    second.resolve("# Notes (stale)");
    await vi.waitFor(() =>
      expect(h.setPendingContentSearchNav).toHaveBeenCalledWith(tab.id, 7, ""),
    );

    expect(ingest).not.toHaveBeenCalled();
    expect(useDocumentStore.getState().isReadOnly(tab.id)).toBe(false);
    expect(useDocumentStore.getState().getDocument(tab.id)?.content).toBe("# Edited");
    expect(useDocumentStore.getState().getDocument(tab.id)?.documentId).toBe(documentId);
    expect(useTabStore.getState().findTabByPath(W, "/work/notes.md")?.id).toBe(tab.id);
    ingest.mockRestore();
  });
});

describe("setupFileLinks — re-clicking an already-open file", () => {
  it("keeps an F10 unlock intact instead of re-ingesting and re-locking the tab", async () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    h.readTextFile.mockResolvedValue("# Notes");
    const { term, providers } = makeTerm("notes /work/notes.md:7");
    setupFileLinks(term);

    clickFirstLink(providers);
    const tab = await expectTabAt("/work/notes.md");
    await vi.waitFor(() =>
      expect(h.setPendingContentSearchNav).toHaveBeenCalledWith(tab.id, 7, ""),
    );
    expect(useDocumentStore.getState().isReadOnly(tab.id)).toBe(true);

    // The user explicitly unlocks this tab (F10).
    useDocumentStore.getState().setReadOnly(tab.id, false);

    h.setPendingContentSearchNav.mockClear();
    clickFirstLink(providers);
    // Still the same tab, and the pending line navigation is applied to it.
    await vi.waitFor(() =>
      expect(h.setPendingContentSearchNav).toHaveBeenCalledWith(tab.id, 7, ""),
    );
    expect(useDocumentStore.getState().isReadOnly(tab.id)).toBe(false);
    // Re-clicking must not re-read the file from disk.
    expect(h.readTextFile).toHaveBeenCalledTimes(1);
  });
});
