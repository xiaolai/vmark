// @vitest-environment node
/**
 * Concurrent saves to ONE path must not land out of order.
 *
 * A debounced auto-save and a manual save can be in flight together — that is
 * ordinary, not exotic. Nothing ordered their `atomic_write_file` calls, so if
 * the OLDER write completed second it won on disk, and `applyPostSaveState`
 * then recorded its content as the saved snapshot. The document showed clean
 * against bytes the user had already replaced. The pending-save token
 * protected cleanup bookkeeping; it never ordered writes.
 *
 * Saves to DIFFERENT paths must stay concurrent — serializing every save in
 * the app behind one queue would make a multi-document save as slow as the
 * slowest disk.
 *
 * @coordinates-with services/persistence/saveToPath.ts
 * @coordinates-with services/persistence/serializeByPath.ts
 * @module services/persistence/saveToPath.ordering.test
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => mockInvoke(...a) }));
vi.mock("@/services/history/historyOperations", () => ({ createSnapshot: vi.fn() }));
// Every save reports to the capture funnel (WI-LX1.4); it is async and never
// rejects, so the stand-in resolves like the real one does when it declines.
vi.mock("@/services/coherence/captureFunnel", () => ({
  captureWrite: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("@/services/ime/imeToast", () => ({
  imeToast: { warning: vi.fn(), error: vi.fn(), errorDetail: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock("@/i18n", () => ({ default: { t: (k: string) => k } }));
vi.mock("@/utils/pendingSaves", () => ({
  registerPendingSave: vi.fn(() => Symbol("token")),
  clearPendingSave: vi.fn(),
  clearPendingSaveAfterGrace: vi.fn(),
}));
vi.mock("@/services/workspaces/fileOwnership", () => ({
  resolveWritableFileOwnership: () => ({ ok: true, conflicts: [] }),
  showFileOwnershipConflictToast: vi.fn(),
}));

import { saveToPath } from "./saveToPath";
import { __resetSerializer } from "./serializeByPath";
import { resetSaveTargetClaims } from "./saveTargetClaim";
import { useDocumentStore } from "@/stores/documentStore";
import { useTabStore } from "@/stores/tabStore";
import { useRecentFilesStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";

/**
 * The editor snapshot each post-save step recorded, in completion order. An
 * AUTO save records through markAutoSaved, a manual one through markSaved:
 * watching only one of them makes an ordering assertion vacuous.
 */
const snapshotOrder: string[] = [];
const documentActions = useDocumentStore.getInitialState();
const mockMarkSaved = vi.fn<typeof documentActions.markSaved>((tabId, snaps) => {
  snapshotOrder.push(snaps.editorSnapshot);
  documentActions.markSaved(tabId, snaps);
});
const mockMarkAutoSaved = vi.fn<typeof documentActions.markAutoSaved>((tabId, snaps) => {
  snapshotOrder.push(snaps.editorSnapshot);
  documentActions.markAutoSaved(tabId, snaps);
});
const mockUpdateTabPath = vi.fn(useTabStore.getInitialState().updateTabPath);

/**
 * The document's LIVE path in the real store, so a Save As actually moves it —
 * the identity a late autosave must not be able to reset (audit 20260906, F3).
 */
function livePath(): string | null | undefined {
  return useDocumentStore.getState().getDocument("t")?.filePath;
}

/** Seed one open LF document tab per (tabId, path) in the real stores. */
function seedDocuments(docs: ReadonlyArray<readonly [string, string | null]>): void {
  useTabStore.setState(useTabStore.getInitialState(), true);
  useDocumentStore.setState(useDocumentStore.getInitialState(), true);
  useTabStore.setState({
    tabs: {
      main: docs.map(([id, filePath]) => ({
        kind: "document" as const,
        id,
        title: id,
        isPinned: false,
        filePath,
        formatId: "markdown",
      })),
    },
    updateTabPath: mockUpdateTabPath,
  });
  useDocumentStore.setState({ markSaved: mockMarkSaved, markAutoSaved: mockMarkAutoSaved });
  for (const [id, filePath] of docs) {
    useDocumentStore.getState().initDocument(id, "", filePath);
    useDocumentStore.setState((state) => {
      const doc = state.documents[id];
      if (!doc) throw new Error(`seedDocuments: ${id} was not created`);
      return { documents: { ...state.documents, [id]: { ...doc, lineEnding: "lf", hasBom: false } } };
    });
  }
}

/** A promise plus its resolve handle. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  snapshotOrder.length = 0;
  seedDocuments([["t", "/w/a.md"], ["t2", "/w/b.md"]]);
  useRecentFilesStore.setState(useRecentFilesStore.getInitialState(), true);
  useSettingsStore.getState().resetSettings();
  useSettingsStore.setState((state) => ({
    general: {
      ...state.general,
      lineEndingsOnSave: "preserve",
      historyEnabled: false,
      coherenceCaptureOnSave: false,
    },
    markdown: { ...state.markdown, hardBreakStyleOnSave: "preserve" },
  }));
  resetSaveTargetClaims();
  __resetSerializer();
  mockInvoke.mockResolvedValue(undefined);
});

describe("two saves to the same path", () => {
  it("writes them in submission order even when the first is slower", async () => {
    // Without serialization: OLD resolves after NEW, so disk ends with OLD.
    const slow = deferred();
    const writes: string[] = [];
    mockInvoke.mockImplementation(async (_cmd: string, args: { content: string }) => {
      if (args.content.includes("OLD")) await slow.promise;
      writes.push(args.content);
    });

    const first = saveToPath("t", "/w/a.md", "OLD\n", "auto");
    const second = saveToPath("t", "/w/a.md", "NEW\n", "manual");

    slow.resolve();
    await Promise.all([first, second]);

    expect(writes).toEqual(["OLD\n", "NEW\n"]);
    // The LAST write wins on disk, and it is the newer content.
    expect(writes[writes.length - 1]).toBe("NEW\n");
  });

  it("records the newer content as the saved snapshot, not the older", async () => {
    // The second half of the defect: even when disk ends correct, a late
    // applyPostSaveState from the older save marked the doc clean against
    // content the user had already replaced.
    const slow = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { content: string }) => {
      if (args.content.includes("OLD")) await slow.promise;
    });

    const first = saveToPath("t", "/w/a.md", "OLD\n", "auto");
    const second = saveToPath("t", "/w/a.md", "NEW\n", "manual");
    slow.resolve();
    await Promise.all([first, second]);

    // Both writers observed, in real completion order.
    expect(snapshotOrder).toEqual(["OLD\n", "NEW\n"]);
    expect(snapshotOrder.at(-1)).toBe("NEW\n");
  });

  it("does not start the second write until the first has finished", async () => {
    const gate = deferred();
    let concurrent = 0;
    let maxConcurrent = 0;
    mockInvoke.mockImplementation(async () => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await gate.promise;
      concurrent -= 1;
    });

    const a = saveToPath("t", "/w/a.md", "1\n", "auto");
    const b = saveToPath("t", "/w/a.md", "2\n", "auto");
    gate.resolve();
    await Promise.all([a, b]);

    expect(maxConcurrent).toBe(1);
  });

  it("a failed save does not block the next save to that file", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("EACCES"));

    await expect(saveToPath("t", "/w/a.md", "1\n", "manual")).resolves.toBe(false);
    await expect(saveToPath("t", "/w/a.md", "2\n", "manual")).resolves.toBe(true);
  });

  it("serializes spellings that normalizePath unifies (separators, trailing slash)", async () => {
    // The queue keys on `normalizePath`, the same path identity the pending-save
    // registry and the fs-event router use. It unifies separators, Windows
    // drive-letter case, and trailing slashes — it does NOT resolve "." or ".."
    // segments, so `/w/./a.md` is a different key. That is a deliberate
    // limitation of the shared definition, not of the queue: fixing it here
    // alone would make the save queue disagree with the watcher about which
    // file it is looking at, which is worse than the narrow gap it closes.
    const writes: string[] = [];
    const slow = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { content: string }) => {
      if (args.content.includes("OLD")) await slow.promise;
      writes.push(args.content);
    });

    const first = saveToPath("t", "\\w\\a.md", "OLD\n", "auto");
    const second = saveToPath("t", "/w/a.md", "NEW\n", "manual");
    slow.resolve();
    await Promise.all([first, second]);

    expect(writes).toEqual(["OLD\n", "NEW\n"]);
  });
});

describe("saves to different paths", () => {
  it("still run concurrently — one slow disk must not stall the others", async () => {
    const gate = deferred();
    let bFinished = false;
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === "/w/a.md") await gate.promise;
      else bFinished = true;
    });

    const a = saveToPath("t", "/w/a.md", "A\n", "manual");
    await saveToPath("t2", "/w/b.md", "B\n", "manual");

    expect(bFinished).toBe(true); // did not wait on /w/a.md
    gate.resolve();
    await a;
  });
});

/**
 * Audit 20260906 F3. Per-path serialization puts a save to `/w/a.md` and a
 * Save As to `/w/b.md` in DIFFERENT queues, so they overlap by design. The
 * post-save step used to re-point the document unconditionally, so whichever
 * write finished last named the document — and an autosave that started first
 * and finished last dragged the user back to the file they had just left.
 */
describe("one document, two paths (Save As while a save is in flight)", () => {
  it("a late autosave to the old path does not revert a completed Save As", async () => {
    const held = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      // The old-path autosave write is held open past the Save As.
      if (args.path === "/w/a.md") await held.promise;
    });

    const autosave = saveToPath("t", "/w/a.md", "OLD\n", "auto");
    const saveAs = saveToPath("t", "/w/b.md", "NEW\n", "manual");

    await saveAs;
    expect(livePath()).toBe("/w/b.md");

    held.resolve();
    await autosave;

    expect(livePath()).toBe("/w/b.md");
    expect(mockUpdateTabPath).not.toHaveBeenCalledWith("t", "/w/a.md");
  });

  it("does not record the old file's snapshot over the new destination's", async () => {
    const held = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === "/w/a.md") await held.promise;
    });

    const autosave = saveToPath("t", "/w/a.md", "OLD\n", "auto");
    const saveAs = saveToPath("t", "/w/b.md", "NEW\n", "manual");
    await saveAs;
    held.resolve();
    await autosave;

    expect(snapshotOrder).toEqual(["NEW\n"]);
  });

  // The autosave still WROTE its bytes; only the identity bookkeeping is
  // withheld. It must report success so callers do not treat it as a failure.
  it("still reports the superseded save as written", async () => {
    const held = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === "/w/a.md") await held.promise;
    });

    const autosave = saveToPath("t", "/w/a.md", "OLD\n", "auto");
    await saveToPath("t", "/w/b.md", "NEW\n", "manual");
    held.resolve();

    await expect(autosave).resolves.toBe(true);
  });

  // Completion order must not decide the destination: the user's LAST choice
  // wins even when its write lands first.
  it("the second Save As wins even when the first one completes last", async () => {
    const held = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === "/w/b.md") await held.promise;
    });

    const toB = saveToPath("t", "/w/b.md", "X\n", "manual");
    const toC = saveToPath("t", "/w/c.md", "X\n", "manual");

    await toC;
    expect(livePath()).toBe("/w/c.md");

    held.resolve();
    await toB;

    expect(livePath()).toBe("/w/c.md");
  });

  // An ordinary Save As with nothing racing it must still move the document.
  it("an uncontended Save As still re-points the document", async () => {
    await saveToPath("t", "/w/b.md", "NEW\n", "manual");

    expect(livePath()).toBe("/w/b.md");
    expect(mockUpdateTabPath).toHaveBeenCalledWith("t", "/w/b.md");
  });

  // An untitled document has no live path to match, so only its newest save
  // may name it.
  it("names an untitled document from its newest save only", async () => {
    seedDocuments([["t", null]]);
    const held = deferred();
    mockInvoke.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === "/w/first.md") await held.promise;
    });

    const first = saveToPath("t", "/w/first.md", "X\n", "manual");
    const second = saveToPath("t", "/w/second.md", "X\n", "manual");

    await second;
    held.resolve();
    await first;

    expect(livePath()).toBe("/w/second.md");
  });
});
