/**
 * useWindowClose — the hot-exit capture on quit. A close Rust's quit asked for
 * waits for the session capture after its prompts and before the native close;
 * so does a close the quit joined mid-flight. A plain window close never waits,
 * and a quit cancelled at the capture keeps the window open and answers Rust
 * once.
 */

import { render, act, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";

type EventHandler = (event: { payload: unknown }) => void | Promise<void>;
const listeners = new Map<string, EventHandler>();

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    label: "main",
    listen: vi.fn((eventName: string, handler: EventHandler) => {
      listeners.set(eventName, handler);
      return Promise.resolve(() => {});
    }),
  }),
}));
vi.mock("@/services/media/closeCleanup", () => ({
  cleanupOrphansForClosingTabs: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/services/workspaces/workspaceSession", () => ({
  persistWorkspaceSession: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/contexts/WindowContext", () => ({ useWindowLabel: () => "main" }));

type Prompt = { action: "saved" | "discarded" | "cancelled" };
const mockPrompt = vi.fn<(ctx: { tabId: string; content: string }) => Promise<Prompt>>();
vi.mock("@/services/windowClose/closeSave", () => ({
  promptSaveForDirtyDocument: (ctx: { tabId: string; content: string }) => mockPrompt(ctx),
  promptSaveForMultipleDocuments: vi.fn(),
}));

/** Rust's capture barrier: resolves `proceed` (true = captured, close). */
const mockCapture = vi.fn(
  (_label: string, _discarded: ReadonlySet<string>, _settled: ReadonlyMap<string, string>) =>
    Promise.resolve(true),
);
vi.mock("@/services/windowClose/quitCaptureBarrier", () => ({
  awaitQuitCapture: (label: string, discarded: ReadonlySet<string>, settled: ReadonlyMap<string, string>) =>
    mockCapture(label, discarded, settled),
}));

import { useWindowClose } from "./useWindowClose";

const WINDOW = "main";
const QUIT_REQUEST = { payload: { label: WINDOW, saveAll: false } };
const CLOSE_REQUEST = { payload: WINDOW };

/** The user saves: the document is at rest with the content it was saved with. */
async function userSaves(ctx: { tabId: string; content: string }): Promise<Prompt> {
  useDocumentStore
    .getState()
    .markSaved(ctx.tabId, { editorSnapshot: ctx.content, diskSnapshot: ctx.content });
  return { action: "saved" };
}

function Harness() {
  useWindowClose();
  return null;
}

async function mount() {
  await act(async () => {
    render(<Harness />);
  });
  await waitFor(() => expect(listeners.has("app:quit-requested")).toBe(true));
}

function dirtyTab(content = "edited 标题") {
  const tabId = useTabStore.getState().createTab(WINDOW, "/tmp/a.md");
  useDocumentStore.getState().initDocument(tabId, "on disk", "/tmp/a.md");
  useDocumentStore.getState().setEditorContent(tabId, content);
  return tabId;
}

const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd);

beforeEach(() => {
  listeners.clear();
  useTabStore.getState().removeWindow(WINDOW);
  Object.keys(useDocumentStore.getState().documents).forEach((id) =>
    useDocumentStore.getState().removeDocument(id)
  );
  vi.clearAllMocks();
  vi.mocked(invoke).mockResolvedValue(undefined);
  mockPrompt.mockImplementation(userSaves);
  mockCapture.mockImplementation(() => Promise.resolve(true));
});

describe("useWindowClose — hot-exit capture on quit", () => {
  it("a quit close waits for the capture after the prompt, then closes", async () => {
    const tabId = dirtyTab();
    const order: string[] = [];
    mockPrompt.mockImplementationOnce(async (ctx) => {
      order.push("prompt");
      return userSaves(ctx);
    });
    mockCapture.mockImplementationOnce(async () => {
      order.push("capture");
      return true;
    });
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "close_window") order.push("close");
    });
    await mount();

    await act(async () => {
      await listeners.get("app:quit-requested")!(QUIT_REQUEST);
    });

    expect(order).toEqual(["prompt", "capture", "close"]);
    const [label, discarded, settled] = mockCapture.mock.calls[0];
    expect(label).toBe(WINDOW);
    expect(discarded.size).toBe(0);
    expect(settled.get(tabId)).toBe("edited 标题");
  });

  it("a plain window close never waits for a capture", async () => {
    dirtyTab();
    await mount();

    await act(async () => {
      await listeners.get("window:close-requested")!(CLOSE_REQUEST);
    });

    expect(mockCapture).not.toHaveBeenCalled();
    expect(calls("close_window")).toHaveLength(1);
  });

  it("a window close that a quit joined mid-prompt waits for the capture", async () => {
    dirtyTab();
    let answerPrompt!: (prompt: Prompt) => void;
    mockPrompt.mockImplementationOnce(async (ctx) => {
      const prompt = await new Promise<Prompt>((resolve) => { answerPrompt = resolve; });
      return prompt.action === "saved" ? userSaves(ctx) : prompt;
    });
    await mount();

    // Traffic light starts the close; Cmd+Q lands while its prompt is open.
    const closing = listeners.get("window:close-requested")!(CLOSE_REQUEST);
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1));
    const quitting = listeners.get("app:quit-requested")!(QUIT_REQUEST);
    answerPrompt({ action: "saved" });
    await act(async () => {
      await Promise.all([closing, quitting]);
    });

    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(calls("close_window")).toHaveLength(1);
  });

  it("a quit cancelled at the capture keeps the window open and answers Rust once", async () => {
    const tabId = dirtyTab();
    mockCapture.mockImplementationOnce(async () => false);
    await mount();

    await act(async () => {
      await listeners.get("app:quit-requested")!(QUIT_REQUEST);
    });

    expect(calls("close_window")).toHaveLength(0);
    expect(calls("cancel_quit")).toHaveLength(1);
    expect(useTabStore.getState().tabs[WINDOW]).toHaveLength(1);
    expect(useDocumentStore.getState().getDocument(tabId)).toBeDefined();
  });

  it("after a cancelled quit, the next plain close does not wait", async () => {
    dirtyTab();
    mockCapture.mockImplementationOnce(async () => false);
    await mount();
    await act(async () => {
      await listeners.get("app:quit-requested")!(QUIT_REQUEST);
    });

    await act(async () => {
      await listeners.get("window:close-requested")!(CLOSE_REQUEST);
    });

    expect(mockCapture).toHaveBeenCalledTimes(1); // the quit's, not the close's
    expect(calls("close_window")).toHaveLength(1);
  });
});
