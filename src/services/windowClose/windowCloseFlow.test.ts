// @vitest-environment node
/**
 * runWindowCloseFlow — revalidation after EVERY await (review findings): the
 * pin dialog and the cleanup/persist steps inside finalize all yield, and an
 * edit landing mid-await must be re-prompted, never destroyed. Plus the
 * save-normalization artifact exemption (window half).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";

const mockCleanup = vi.fn((_tabIds: string[]) => Promise.resolve());
vi.mock("@/services/media/closeCleanup", () => ({
  cleanupOrphansForClosingTabs: (tabIds: string[]) => mockCleanup(tabIds),
}));

const mockPersist = vi.fn(() => Promise.resolve());
vi.mock("@/services/workspaces/workspaceSession", () => ({
  persistWorkspaceSession: (...args: unknown[]) => mockPersist(...args),
}));

/** Mirror the real prompt: "saved" marks the doc saved (settled). */
const settleDoc = (ctx: { tabId: string; content: string }) =>
  useDocumentStore.getState().markSaved(ctx.tabId, ctx.content);
const mockPromptSingle = vi.fn(
  async (ctx: { tabId: string; content: string }): Promise<{ action: "saved" | "discarded" | "cancelled" }> => {
    settleDoc(ctx);
    return { action: "saved" };
  },
);
const mockPromptMulti = vi.fn(
  async (ctxs: Array<{ tabId: string; content: string }>) => {
    ctxs.forEach(settleDoc);
    return { action: "saved-all" as const };
  },
);
vi.mock("./closeSave", () => ({
  promptSaveForDirtyDocument: (...args: unknown[]) =>
    (mockPromptSingle as (...a: unknown[]) => unknown)(...args),
  promptSaveForMultipleDocuments: (...args: unknown[]) =>
    (mockPromptMulti as (...a: unknown[]) => unknown)(...args),
}));

const mockAsk = vi.fn(() => Promise.resolve(true));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...args: unknown[]) => mockAsk(...args),
}));

const mockRetire = vi.fn((_ids: string[]) => Promise.resolve());
const mockUnretire = vi.fn((_ids: string[]) => {});
vi.mock("@/services/persistence/crashRecovery", () => ({
  retireRecoveryTabs: (ids: string[]) => mockRetire(ids),
  unretireRecoveryTabs: (ids: string[]) => mockUnretire(ids),
}));

/** The Rust capture barrier: answers `proceed` (true = captured, close). */
const mockAwaitQuitCapture = vi.fn(
  (_label: string, _discarded: ReadonlySet<string>, _settled: ReadonlyMap<string, string>) =>
    Promise.resolve(true),
);
vi.mock("./quitCaptureBarrier", () => ({
  awaitQuitCapture: (...args: [string, ReadonlySet<string>, ReadonlyMap<string, string>]) =>
    mockAwaitQuitCapture(...args),
}));

import { runWindowCloseFlow } from "./windowCloseFlow";

const WINDOW = "main";
const log = () => {};

function resetStores() {
  useTabStore.getState().removeWindow(WINDOW);
  Object.keys(useDocumentStore.getState().documents).forEach((id) =>
    useDocumentStore.getState().removeDocument(id)
  );
}

function closeWindowCalls() {
  return vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "close_window");
}

beforeEach(() => {
  resetStores();
  vi.clearAllMocks();
  vi.mocked(invoke).mockResolvedValue(undefined);
  mockAwaitQuitCapture.mockImplementation(() => Promise.resolve(true));
});

// Cleanup and persistence are awaits between "all documents at rest" and the
// teardown — an edit (human or MCP) landing there was silently destroyed.
describe("runWindowCloseFlow — edit landing during finalize", () => {
  it("re-prompts instead of destroying an edit that lands during cleanup", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");

    mockCleanup.mockImplementationOnce(async () => {
      // An MCP write lands while cleanup does its file IO.
      useDocumentStore.getState().setEditorContent(tabId, "landed during cleanup");
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    // The mid-cleanup edit produced a PROMPT — it was not silently dropped.
    expect(mockPromptSingle).toHaveBeenCalledTimes(1);
    expect(mockPromptSingle).toHaveBeenCalledWith(
      expect.objectContaining({ content: "landed during cleanup" })
    );
    expect(closeWindowCalls()).toHaveLength(1);
  });

  it("re-prompts instead of destroying an edit that lands during persistence", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");

    mockPersist.mockImplementationOnce(async () => {
      useDocumentStore.getState().setEditorContent(tabId, "landed during persist");
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    expect(mockPromptSingle).toHaveBeenCalledWith(
      expect.objectContaining({ content: "landed during persist" })
    );
  });

  it("refuses when documents never come to rest — nothing torn down", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");

    let n = 0;
    mockCleanup.mockImplementation(async () => {
      useDocumentStore.getState().setEditorContent(tabId, `writer keeps going ${++n}`);
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(false);
    expect(closeWindowCalls()).toHaveLength(0);
    expect(useTabStore.getState().tabs[WINDOW]).toHaveLength(1);
    expect(useDocumentStore.getState().getDocument(tabId)).toBeDefined();
  });
});

// The pin dialog can sit open for minutes — the dirty set must be revalidated
// after it, not carried over from before.
describe("runWindowCloseFlow — edit landing during the pin dialog", () => {
  it("prompts for an edit that landed while the pin dialog was open", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");
    useTabStore.getState().togglePin(WINDOW, tabId);

    mockAsk.mockImplementationOnce(async () => {
      useDocumentStore.getState().setEditorContent(tabId, "typed during pin dialog");
      return true; // the user confirms closing pinned tabs
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    expect(mockAsk).toHaveBeenCalledTimes(1); // pins are asked about once
    expect(mockPromptSingle).toHaveBeenCalledWith(
      expect.objectContaining({ content: "typed during pin dialog" })
    );
    expect(closeWindowCalls()).toHaveLength(1);
  });
});

// The window half of the save-normalization artifact: "saved" that leaves
// isDirty standing on an UNCHANGED buffer must not re-prompt, and must not
// exhaust the attempt bound into a refused close.
describe("runWindowCloseFlow — save-normalization artifact", () => {
  it("closes after one prompt when the save leaves isDirty on unchanged content", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/breaks.md");
    useDocumentStore.getState().initDocument(tabId, "v1", "/tmp/breaks.md");
    useDocumentStore.getState().setEditorContent(tabId, "line  \nnext");

    mockPromptSingle.mockImplementationOnce(async (ctx) => {
      // The save normalizes hard breaks: saved bytes differ from the buffer,
      // so markSaved leaves isDirty TRUE with no edit having landed.
      useDocumentStore.getState().markSaved(ctx.tabId, "line\\\nnext");
      return { action: "saved" as const };
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    expect(mockPromptSingle).toHaveBeenCalledTimes(1);
    expect(closeWindowCalls()).toHaveLength(1);
  });

  it("applies the exemption per document in the multi-doc prompt", async () => {
    const a = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(a, "v1", "/tmp/a.md");
    useDocumentStore.getState().setEditorContent(a, "a  \nbreaks");
    const b = useTabStore.getState().createTab(WINDOW, "/tmp/b.md");
    useDocumentStore.getState().initDocument(b, "v1", "/tmp/b.md");
    useDocumentStore.getState().setEditorContent(b, "plain");

    mockPromptMulti.mockImplementationOnce(async (ctxs) => {
      for (const ctx of ctxs) {
        // Doc a: normalization artifact. Doc b: clean save.
        const saved = ctx.tabId === a ? "a\\\nbreaks" : ctx.content;
        useDocumentStore.getState().markSaved(ctx.tabId, saved);
      }
      return { action: "saved-all" as const };
    });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    expect(mockPromptMulti).toHaveBeenCalledTimes(1);
    expect(mockPromptSingle).not.toHaveBeenCalled();
    expect(closeWindowCalls()).toHaveLength(1);
  });

  it("does NOT extend the exemption past a real edit", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/breaks.md");
    useDocumentStore.getState().initDocument(tabId, "v1", "/tmp/breaks.md");
    useDocumentStore.getState().setEditorContent(tabId, "line  \nnext");

    mockPromptSingle
      .mockImplementationOnce(async (ctx) => {
        useDocumentStore.getState().markSaved(ctx.tabId, "line\\\nnext");
        // A concurrent write changes the buffer — the exemption must void.
        useDocumentStore.getState().setEditorContent(ctx.tabId, "line  \nnext plus more");
        return { action: "saved" as const };
      })
      .mockImplementationOnce(async (ctx) => {
        settleDoc(ctx);
        return { action: "saved" as const };
      });

    const result = await runWindowCloseFlow(WINDOW, log);

    expect(result).toBe(true);
    expect(mockPromptSingle).toHaveBeenCalledTimes(2);
    expect(mockPromptSingle).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "line  \nnext plus more" })
    );
  });
});

// #1658: a discarded buffer's recovery snapshot survived Quit, because the
// delete was fire-and-forget and the process exited first.
describe("runWindowCloseFlow — recovery snapshots (#1658)", () => {
  it("durably retires snapshots of every tab BEFORE close_window", async () => {
    const a = useTabStore.getState().createTab(WINDOW, null);
    const b = useTabStore.getState().createTab(WINDOW, "/tmp/b.md");
    useDocumentStore.getState().initDocument(a, "", null);
    useDocumentStore.getState().initDocument(b, "x", "/tmp/b.md");
    useDocumentStore.getState().setEditorContent(a, "丢弃的文字 discarded");
    mockPromptSingle.mockImplementationOnce(async () => ({ action: "discarded" }) as never);

    const order: string[] = [];
    let retireDone = false;
    mockRetire.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 5));
      retireDone = true;
      order.push("retired");
    });
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "close_window") {
        expect(retireDone).toBe(true);
        order.push("close_window");
      }
    });

    expect(await runWindowCloseFlow(WINDOW, log)).toBe(true);
    expect(order).toEqual(["retired", "close_window"]);
    expect(mockRetire).toHaveBeenCalledWith(expect.arrayContaining([a, b]));
    expect(mockUnretire).not.toHaveBeenCalled();
  });

  it("does not touch snapshots when the user cancels", async () => {
    const a = useTabStore.getState().createTab(WINDOW, null);
    useDocumentStore.getState().initDocument(a, "", null);
    useDocumentStore.getState().setEditorContent(a, "keep");
    mockPromptSingle.mockImplementationOnce(async () => ({ action: "cancelled" }) as never);

    expect(await runWindowCloseFlow(WINDOW, log)).toBe(false);
    expect(mockRetire).not.toHaveBeenCalled();
    expect(closeWindowCalls()).toHaveLength(0);
  });

  it("lifts the retirement when an edit lands during the delete (window stays)", async () => {
    const a = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(a, "clean", "/tmp/a.md");
    mockRetire.mockImplementationOnce(async () => {
      useDocumentStore.getState().setEditorContent(a, "landed");
    });

    expect(await runWindowCloseFlow(WINDOW, log)).toBe(true);
    expect(mockUnretire).toHaveBeenCalledWith([a]);
  });

  it("lifts the retirement when close_window rejects", async () => {
    const a = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(a, "clean", "/tmp/a.md");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("nope"));

    await expect(runWindowCloseFlow(WINDOW, log)).rejects.toThrow("nope");
    expect(mockUnretire).toHaveBeenCalledWith([a]);
  });
});

// Hot exit on quit: the session is captured after every prompt (a saved or
// discarded document must not come back dirty) and before the native close
// (the window must not be missing from it).
describe("runWindowCloseFlow — quit capture barrier", () => {
  const QUIT = { isQuit: () => true };

  function dirtyTab(content = "edited") {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "on disk", "/tmp/a.md");
    useDocumentStore.getState().setEditorContent(tabId, content);
    return tabId;
  }

  it("a plain window close never waits for a capture", async () => {
    dirtyTab();
    await expect(runWindowCloseFlow(WINDOW, log)).resolves.toBe(true);
    expect(mockAwaitQuitCapture).not.toHaveBeenCalled();
    expect(closeWindowCalls()).toHaveLength(1);
  });

  it("waits after the prompt and before close_window, reporting what was saved", async () => {
    const tabId = dirtyTab("saved text");
    const order: string[] = [];
    mockPromptSingle.mockImplementationOnce(async (ctx) => {
      order.push("prompt");
      settleDoc(ctx);
      return { action: "saved" as const };
    });
    mockAwaitQuitCapture.mockImplementationOnce(async () => {
      order.push("capture");
      return true;
    });
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "close_window") order.push("close");
    });

    await expect(runWindowCloseFlow(WINDOW, log, QUIT)).resolves.toBe(true);

    expect(order).toEqual(["prompt", "capture", "close"]);
    const [label, discarded, settled] = mockAwaitQuitCapture.mock.calls[0];
    expect(label).toBe(WINDOW);
    expect([...discarded]).toEqual([]);
    expect(settled.get(tabId)).toBe("saved text");
  });

  it("reports a discarded document as discarded", async () => {
    const tabId = dirtyTab();
    mockPromptSingle.mockImplementationOnce(async () => ({ action: "discarded" as const }));

    await expect(runWindowCloseFlow(WINDOW, log, QUIT)).resolves.toBe(true);

    expect([...mockAwaitQuitCapture.mock.calls[0][1]]).toEqual([tabId]);
  });

  it("stays open, intact and crash-recoverable when the quit is cancelled", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");
    mockAwaitQuitCapture.mockImplementationOnce(async () => false);

    await expect(runWindowCloseFlow(WINDOW, log, QUIT)).resolves.toBe(false);

    expect(closeWindowCalls()).toHaveLength(0);
    expect(mockRetire).not.toHaveBeenCalled();
    expect(useTabStore.getState().tabs[WINDOW]).toHaveLength(1);
    expect(useDocumentStore.getState().getDocument(tabId)).toBeDefined();
  });

  it("prompts for an edit that landed during the wait, then reports again", async () => {
    const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
    useDocumentStore.getState().initDocument(tabId, "clean", "/tmp/a.md");
    mockAwaitQuitCapture.mockImplementationOnce(async () => {
      useDocumentStore.getState().setEditorContent(tabId, "typed while waiting");
      return true;
    });

    await expect(runWindowCloseFlow(WINDOW, log, QUIT)).resolves.toBe(true);

    expect(mockPromptSingle).toHaveBeenCalledWith(
      expect.objectContaining({ content: "typed while waiting" })
    );
    // Reported twice: Rust recaptures the window with the new decision.
    expect(mockAwaitQuitCapture).toHaveBeenCalledTimes(2);
    expect(mockAwaitQuitCapture.mock.calls[1][2].get(tabId)).toBe("typed while waiting");
    expect(closeWindowCalls()).toHaveLength(1);
  });

  it("reads whether it is a quit at finalize, so a quit joining mid-prompt waits", async () => {
    dirtyTab();
    let quitting = false;
    mockPromptSingle.mockImplementationOnce(async (ctx) => {
      quitting = true; // Cmd+Q arrives while the save prompt is open
      settleDoc(ctx);
      return { action: "saved" as const };
    });

    await runWindowCloseFlow(WINDOW, log, { isQuit: () => quitting });

    expect(mockAwaitQuitCapture).toHaveBeenCalledTimes(1);
  });
});
