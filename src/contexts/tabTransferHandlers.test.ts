// @vitest-environment node
/**
 * Destination-side tab-transfer handlers.
 *
 * The critical contract under test: `prepare` reports the tab's LIVE state and
 * destroys nothing; `commit` removes the tab and acknowledges it. A destination
 * that cannot honor the request must refuse (accepted: false) rather than let
 * the source restore a stale snapshot over the user's newer edits.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { TabRemovalAck } from "@/types/tabTransfer";

const { mockEmit } = vi.hoisted(() => ({ mockEmit: vi.fn(() => Promise.resolve()) }));

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "doc-2", emit: mockEmit }),
}));

vi.mock("@/utils/debug", () => ({
  windowCloseWarn: vi.fn(),
  windowContextError: vi.fn(),
}));
vi.mock("@/services/workspaces/openWorkspaceWithConfig", () => ({
  openWorkspaceWithConfig: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("@/utils/openPolicy", () => ({
  resolveWorkspaceRootForExternalFile: vi.fn(() => null),
}));

import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const mockInvoke = vi.mocked(invoke);
/** Wraps the REAL detachTab: the call is recorded and the tab really leaves. */
const mockDetachTab = vi.fn(useTabStore.getInitialState().detachTab);

/** Put exactly these tabs in this (the destination) window of the real store. */
function seedWindowTabs(ids: readonly string[]): void {
  const titles: Record<string, [string, string]> = {
    "tab-1": ["Doc 1", "/f.md"],
    "tab-2": ["Doc 2", "/g.md"],
  };
  useTabStore.setState({
    tabs: {
      "doc-2": ids.map((id) => {
        const [title, filePath] = titles[id] ?? [id, null];
        return { kind: "document" as const, id, title, filePath, isPinned: false, formatId: "markdown" };
      }),
    },
  });
}

/** Every Tauri command invoked, in order — `close_window` takes no arguments, so only its name shows a close. */
const invokedCommands = () => mockInvoke.mock.calls.map(([command]) => command);

/** Read the ack the handler emitted back to Rust. */
function emittedAck(): TabRemovalAck {
  const call = mockEmit.mock.calls.find((c) => c[0] === "tab:remove-ack");
  expect(call, "handler must acknowledge every removal request").toBeDefined();
  return (call as unknown as [string, TabRemovalAck])[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  useTabStore.setState(useTabStore.getInitialState(), true);
  useDocumentStore.setState(useDocumentStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  useTabStore.setState({ detachTab: mockDetachTab });
  useWorkspaceStore.setState({ rootPath: "/ws" });
  seedWindowTabs(["tab-1", "tab-2"]);
  // The destination has edited the document since the transfer landed.
  useDocumentStore.getState().initDocument("tab-1", "# Original", "/f.md");
  useDocumentStore.getState().setEditorContent("tab-1", "# Edited in destination");
  mockInvoke.mockResolvedValue(undefined);
});

describe("handleTabRemovalRequest — prepare", () => {
  it("acks with the destination's LIVE content, not the pre-transfer snapshot", async () => {
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-1",
      tabId: "tab-1",
      phase: "prepare",
    });

    const ack = emittedAck();
    expect(ack.accepted).toBe(true);
    expect(ack.requestId).toBe("req-1");
    expect(ack.data).toEqual({
      tabId: "tab-1",
      title: "Doc 1",
      filePath: "/f.md",
      content: "# Edited in destination",
      savedContent: "# Original",
      isDirty: true,
      workspaceRoot: "/ws",
    });
  });

  it("destroys nothing — prepare must not remove the tab", async () => {
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-1",
      tabId: "tab-1",
      phase: "prepare",
    });

    expect(mockDetachTab).not.toHaveBeenCalled();
    expect(invokedCommands()).not.toContain("close_window");
  });

  it("refuses when the tab is no longer in this window", async () => {
    seedWindowTabs([]);
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-1",
      tabId: "tab-1",
      phase: "prepare",
    });

    const ack = emittedAck();
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("tabNotFound");
    expect(ack.data).toBeUndefined();
    expect(mockDetachTab).not.toHaveBeenCalled();
  });

  it("refuses when the document behind the tab is gone", async () => {
    useDocumentStore.getState().removeDocument("tab-1");
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-1",
      tabId: "tab-1",
      phase: "prepare",
    });

    const ack = emittedAck();
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("documentNotFound");
    expect(mockDetachTab).not.toHaveBeenCalled();
  });
});

describe("handleTabRemovalRequest — commit", () => {
  it("removes the tab and acknowledges the removal", async () => {
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-2",
      tabId: "tab-1",
      phase: "commit",
    });

    expect(mockDetachTab).toHaveBeenCalledWith("doc-2", "tab-1");
    expect(useTabStore.getState().getTabsByWindow("doc-2").map((t) => t.id)).toEqual(["tab-2"]);
    const ack = emittedAck();
    expect(ack.accepted).toBe(true);
    expect(ack.phase).toBe("commit");
  });

  it("acknowledges before the window closes itself", async () => {
    // The auto-close of an emptied doc window must not race the ack — the source
    // is blocked on it.
    seedWindowTabs(["tab-1"]); // no tabs left after the removal

    const order: string[] = [];
    mockEmit.mockImplementation((event: string) => {
      order.push(`emit:${event}`);
      return Promise.resolve();
    });
    mockInvoke.mockImplementation((cmd: string) => {
      order.push(`invoke:${cmd}`);
      return Promise.resolve(undefined);
    });

    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-2",
      tabId: "tab-1",
      phase: "commit",
    });

    expect(order).toEqual(["emit:tab:remove-ack", "invoke:close_window"]);
  });

  it("refuses an unknown phase instead of removing the tab", async () => {
    // Zero trust at the boundary: a malformed payload must never fall through
    // to the destructive branch.
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-3",
      tabId: "tab-1",
      phase: "delete" as unknown as "commit",
    });

    expect(mockDetachTab).not.toHaveBeenCalled();
    const ack = emittedAck();
    expect(ack.accepted).toBe(false);
    expect(ack.reason).toBe("unknownPhase");
  });

  it("is idempotent — committing an already-removed tab still acks", async () => {
    seedWindowTabs([]);
    const { handleTabRemovalRequest } = await import("./tabTransferHandlers");
    await handleTabRemovalRequest("doc-2", {
      requestId: "req-2",
      tabId: "gone",
      phase: "commit",
    });

    expect(emittedAck().accepted).toBe(true);
  });
});
