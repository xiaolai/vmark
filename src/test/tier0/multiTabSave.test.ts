// @vitest-environment node
/**
 * Tier-0 multi-tab manual save re-entry: the save guard is per document, not
 * per window. Saving one tab must not drop another tab's save while the first
 * save's journal and history bookkeeping is still settling; re-entry on the
 * same tab (including a second Save As dialog) stays blocked.
 *
 * Real stores and save pipeline over the stateful disk fake; only
 * `@tauri-apps/*` and the history snapshot backend are replaced.
 *
 * @module test/tier0/multiTabSave.test
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("@tauri-apps/plugin-fs", async () => {
  const { statefulFs } = await import("@/test/statefulFsFake");
  return statefulFs.fsModule();
});
vi.mock("@tauri-apps/api/core", async () => {
  const { statefulFs } = await import("@/test/statefulFsFake");
  return statefulFs.coreModule();
});
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
  open: vi.fn(),
  message: vi.fn(),
  ask: vi.fn(),
  confirm: vi.fn(),
}));

const createSnapshot = vi.hoisted(() =>
  vi.fn((_path: string, _output: string, _type: string) => Promise.resolve())
);
vi.mock("@/services/history/historyOperations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/history/historyOperations")>();
  return { ...actual, createSnapshot };
});

import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { handleMoveTo, handleSave, handleSaveAs } from "@/services/files/fileSave";
import { useTabStore } from "@/stores/tabStore";
import { __resetSerializer } from "@/services/persistence/serializeByPath";
import { resetSaveTargetClaims } from "@/services/persistence/saveTargetClaim";
import { statefulFs } from "@/test/statefulFsFake";
import { WINDOW, ROOT, resetTier0, openDocInTab, editDoc, doc } from "./harness";

const DOC_A = `${ROOT}/doc-a.md`;
const DOC_B = `${ROOT}/doc-b.md`;
const ORIGINAL = "# Doc\n\noriginal body\n";
const EDITED_A = "# Doc A\n\nfirst edit\n";
const EDITED_B = "# Doc B\n\nsecond edit\n";
const LATER_A = "# Doc A\n\nlater edit\n";

beforeEach(() => {
  resetTier0();
  statefulFs.stubCommand("coherence_capture", () => null);
  statefulFs.stubCommand("coherence_head", () => null);
  statefulFs.stubCommand("register_dock_recent", () => undefined);
  __resetSerializer();
  resetSaveTargetClaims();
  vi.mocked(saveDialog).mockReset();
  createSnapshot.mockReset();
  createSnapshot.mockImplementation(() => Promise.resolve());
});

afterEach(() => {
  vi.useRealTimers();
});

describe("manual save guard — per document, not per window", () => {
  it("saves tab B while tab A's save is still finishing bookkeeping", async () => {
    const tabA = await openDocInTab(DOC_A, ORIGINAL);
    const tabB = await openDocInTab(DOC_B, ORIGINAL);
    useTabStore.getState().setActiveTab(WINDOW, tabA);
    editDoc(tabA, EDITED_A);

    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    createSnapshot.mockImplementation((path: string) =>
      path === DOC_A ? gateA : Promise.resolve()
    );

    const savingA = handleSave(WINDOW);
    try {
      await vi.waitFor(() =>
        expect(createSnapshot).toHaveBeenCalledWith(
          DOC_A,
          EDITED_A,
          "manual",
          expect.anything(),
          null
        )
      );
      // Tab A is clean on disk, but its handleSave is still held by the
      // history snapshot — the old window-level guard was held too.
      expect(statefulFs.read(DOC_A)).toBe(EDITED_A);
      expect(doc(tabA).isDirty).toBe(false);

      useTabStore.getState().setActiveTab(WINDOW, tabB);
      editDoc(tabB, EDITED_B);
      await handleSave(WINDOW);

      expect(statefulFs.read(DOC_B)).toBe(EDITED_B);
      expect(doc(tabB).isDirty).toBe(false);
    } finally {
      releaseA();
      await savingA;
    }
  });

  it("blocks re-entry of the same tab while its first save is finishing", async () => {
    const tabId = await openDocInTab(DOC_A, ORIGINAL);
    editDoc(tabId, EDITED_A);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    createSnapshot.mockImplementation((path: string) =>
      path === DOC_A ? gate : Promise.resolve()
    );

    const first = handleSave(WINDOW);
    await vi.waitFor(() => expect(createSnapshot).toHaveBeenCalledTimes(1));
    expect(doc(tabId).isDirty).toBe(false);

    editDoc(tabId, LATER_A);
    const second = handleSave(WINDOW);
    release();
    await Promise.all([first, second]);

    // The second call was refused by the tab's guard: the later edit is still
    // unsaved, and the first save's bytes are the only thing written.
    expect(statefulFs.writesTo(DOC_A)).toEqual([
      { path: DOC_A, content: EDITED_A, via: "atomic_write_file" },
    ]);
    expect(statefulFs.read(DOC_A)).toBe(EDITED_A);
    expect(doc(tabId).isDirty).toBe(true);
  });

  it("keeps double Save As on the same tab to one dialog", async () => {
    await openDocInTab(DOC_A, ORIGINAL);
    let resolveDialog!: (value: string | null) => void;
    vi.mocked(saveDialog).mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          resolveDialog = resolve;
        })
    );

    const first = handleSaveAs(WINDOW);
    await vi.waitFor(() => expect(saveDialog).toHaveBeenCalledTimes(1));
    await handleSaveAs(WINDOW);

    expect(saveDialog).toHaveBeenCalledTimes(1);
    resolveDialog(null);
    await first;
  });

  it("Move To does not start while another tab's save is still finishing", async () => {
    const tabA = await openDocInTab(DOC_A, ORIGINAL);
    const tabB = await openDocInTab(DOC_B, ORIGINAL);
    useTabStore.getState().setActiveTab(WINDOW, tabA);
    editDoc(tabA, EDITED_A);

    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    createSnapshot.mockImplementation((path: string) =>
      path === DOC_A ? gateA : Promise.resolve()
    );

    const savingA = handleSave(WINDOW);
    try {
      await vi.waitFor(() => expect(createSnapshot).toHaveBeenCalledTimes(1));
      useTabStore.getState().setActiveTab(WINDOW, tabB);
      await handleMoveTo(WINDOW);
      expect(saveDialog).not.toHaveBeenCalled();
    } finally {
      releaseA();
      await savingA;
    }
  });
});
