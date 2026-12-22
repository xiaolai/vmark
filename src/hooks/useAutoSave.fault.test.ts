/**
 * Fault Injection Tests for useAutoSave
 *
 * Verifies error recovery when saveToPath rejects (disk full, permission denied, etc.).
 * Complements useAutoSave.test.ts which covers normal operation.
 *
 * @module hooks/useAutoSave.fault.test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

// Mock dependencies before importing the hook
vi.mock("@/contexts/WindowContext", () => ({
  useWindowLabel: vi.fn(() => "main"),
}));

vi.mock("@/services/persistence/saveToPath", () => ({
  saveToPath: vi.fn(),
}));

vi.mock("@/utils/reentryGuard", () => ({
  isOperationInProgress: vi.fn(() => false),
  saveGuardOperation: (tabId: string) => `save:${tabId}`,
}));

vi.mock("@/utils/debug", () => ({
  autoSaveLog: vi.fn(),
  saveError: vi.fn(),
}));

import { useAutoSave } from "./useAutoSave";
import { useDocumentStore } from "@/stores/documentStore";
import { useTabStore } from "@/stores/tabStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { saveToPath } from "@/services/persistence/saveToPath";
import { saveError } from "@/utils/debug";

/**
 * Seed the REAL tab and document stores: one tab per entry in window "main",
 * each document edited away from its saved text so it is dirty.
 */
function seedDirtyTabs(docs: ReadonlyArray<{ id: string; filePath: string; content: string }>): void {
  useTabStore.setState(useTabStore.getInitialState(), true);
  useDocumentStore.setState(useDocumentStore.getInitialState(), true);
  useTabStore.setState({
    tabs: {
      main: docs.map(({ id, filePath }) => ({
        kind: "document" as const,
        id,
        title: id,
        isPinned: false,
        filePath,
        formatId: "markdown",
      })),
    },
  });
  for (const { id, filePath, content } of docs) {
    useDocumentStore.getState().initDocument(id, "", filePath);
    useDocumentStore.getState().setEditorContent(id, content);
  }
}

describe("useAutoSave — fault injection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    // Default: auto-save enabled with 1 second interval
    useSettingsStore.getState().resetSettings();
    useSettingsStore.setState((state) => ({
      general: { ...state.general, autoSaveEnabled: true, autoSaveInterval: 1 },
    }));

    seedDirtyTabs([{ id: "tab-1", filePath: "/tmp/doc.md", content: "Hello World" }]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("catches ENOSPC (disk full) rejection without crashing", async () => {
    const enospcError = new Error("ENOSPC: no space left on device");
    vi.mocked(saveToPath).mockRejectedValue(enospcError);

    renderHook(() => useAutoSave());

    // First interval fires — save should be attempted and error caught
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(saveToPath).toHaveBeenCalledTimes(1);
    expect(saveError).toHaveBeenCalledWith(
      "Auto-save failed for",
      "/tmp/doc.md",
      enospcError
    );
  });

  it("retries save on the next cycle after ENOSPC failure", async () => {
    // First attempt fails, second succeeds
    vi.mocked(saveToPath)
      .mockRejectedValueOnce(new Error("ENOSPC: no space left on device"))
      .mockResolvedValueOnce(true);

    renderHook(() => useAutoSave());

    // First interval: fails with ENOSPC
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(1);

    // The failed save does not set lastSaveRef, so no debounce applies.
    // Second interval: retries and succeeds
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(2);
    expect(saveToPath).toHaveBeenLastCalledWith(
      "tab-1",
      "/tmp/doc.md",
      "Hello World",
      "auto"
    );
  });

  it("document remains dirty after save failure (not marked as saved)", async () => {
    vi.mocked(saveToPath).mockRejectedValue(new Error("ENOSPC: no space left on device"));

    renderHook(() => useAutoSave());

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    // saveToPath marks the document saved itself — but since it rejected,
    // useAutoSave must not mark it either: the real document stays dirty, so
    // the next cycle retries.
    expect(useDocumentStore.getState().getDocument("tab-1")?.isDirty).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    // Second attempt was made because doc was still dirty
    expect(saveToPath).toHaveBeenCalledTimes(2);
  });

  it("handles permission denied error without crashing", async () => {
    const permError = new Error("EACCES: permission denied, open '/tmp/doc.md'");
    vi.mocked(saveToPath).mockRejectedValue(permError);

    renderHook(() => useAutoSave());

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(saveToPath).toHaveBeenCalledTimes(1);
    expect(saveError).toHaveBeenCalledWith(
      "Auto-save failed for",
      "/tmp/doc.md",
      permError
    );
  });

  it("handles non-Error rejection (string thrown) gracefully", async () => {
    vi.mocked(saveToPath).mockRejectedValue("unexpected string error");

    renderHook(() => useAutoSave());

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(saveToPath).toHaveBeenCalledTimes(1);
    expect(saveError).toHaveBeenCalledWith(
      "Auto-save failed for",
      "/tmp/doc.md",
      "unexpected string error"
    );
  });

  it("saves remaining tabs when first tab hits disk full", async () => {
    seedDirtyTabs(
      ["tab-1", "tab-2", "tab-3"].map((tabId) => ({
        id: tabId,
        filePath: `/tmp/${tabId}.md`,
        content: `Content ${tabId}`,
      })),
    );

    // Tab 1 fails, tab 2 and 3 succeed
    vi.mocked(saveToPath)
      .mockRejectedValueOnce(new Error("ENOSPC: no space left on device"))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);

    renderHook(() => useAutoSave());

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    // All three tabs should have been attempted
    expect(saveToPath).toHaveBeenCalledTimes(3);
    expect(saveToPath).toHaveBeenCalledWith("tab-1", "/tmp/tab-1.md", "Content tab-1", "auto");
    expect(saveToPath).toHaveBeenCalledWith("tab-2", "/tmp/tab-2.md", "Content tab-2", "auto");
    expect(saveToPath).toHaveBeenCalledWith("tab-3", "/tmp/tab-3.md", "Content tab-3", "auto");
  });

  it("clears reentry guard after all saves fail (allows retry next cycle)", async () => {
    // All saves fail
    vi.mocked(saveToPath).mockRejectedValue(new Error("ENOSPC"));

    seedDirtyTabs([
      { id: "tab-1", filePath: "/tmp/doc.md", content: "Content" },
      { id: "tab-2", filePath: "/tmp/doc.md", content: "Content" },
    ]);

    renderHook(() => useAutoSave());

    // First cycle: all fail
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(2);

    // Second cycle: should retry (reentry guard was cleared in finally block)
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(4);
  });

  it("does not update lastSaveRef when all saves fail (no debounce on retry)", async () => {
    vi.mocked(saveToPath).mockRejectedValue(new Error("ENOSPC"));

    renderHook(() => useAutoSave());

    // First cycle: fails
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(1);

    // Immediately next cycle (1s later): should retry without 5s debounce
    // because lastSaveRef was NOT updated (no successful save)
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(2);

    // And again at 3s
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(3);
  });

  it("applies debounce only after a successful save, not after failures", async () => {
    // First call fails, second succeeds
    vi.mocked(saveToPath)
      .mockRejectedValueOnce(new Error("ENOSPC"))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);

    renderHook(() => useAutoSave());

    // 1s: fails — no debounce applied
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(1);

    // 2s: retries immediately (no debounce) — succeeds this time
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(2);

    // 3s: debounce now applies (5s from last success)
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(2); // still 2

    // 7s: past debounce window — should save again
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(saveToPath).toHaveBeenCalledTimes(3);
  });
});
