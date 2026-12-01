// @vitest-environment node
/**
 * awaitQuitCapture — the window side of the quit-time hot-exit barrier, driven
 * at the Tauri event boundary: it listens for the answer BEFORE reporting
 * ready, reports what the user discarded and saved, closes only on
 * `proceed: true` for its own label, and never holds a close over a barrier it
 * cannot reach.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  awaitQuitCapture,
  QUIT_CAPTURE_FINISHED_EVENT,
  QUIT_WINDOW_RESOLVED_EVENT,
} from "./quitCaptureBarrier";

type Handler = (event: { payload: unknown }) => void;

const order: string[] = [];
let answerHandler: Handler | null = null;
const unlisten = vi.fn();
const emit = vi.fn<(event: string, payload: unknown) => Promise<void>>();

/** Make Rust answer every report with `reply` (or not at all for `null`). */
function rustAnswers(reply: unknown) {
  emit.mockImplementation(async (event) => {
    order.push(`emit:${event}`);
    if (reply !== null) answerHandler?.({ payload: reply });
  });
}

beforeEach(() => {
  order.length = 0;
  answerHandler = null;
  unlisten.mockReset();
  emit.mockReset();
  vi.mocked(listen).mockImplementation(async (event, handler) => {
    order.push(`listen:${event}`);
    answerHandler = handler as unknown as Handler;
    return unlisten;
  });
  vi.mocked(getCurrentWebviewWindow).mockReturnValue({
    emit,
  } as unknown as ReturnType<typeof getCurrentWebviewWindow>);
});

const log = () => {};
const NONE = new Set<string>();
const NO_SAVES = new Map<string, string>();

describe("awaitQuitCapture", () => {
  it("listens for the answer before reporting ready, then closes on proceed", async () => {
    rustAnswers({ label: "main", proceed: true });
    await expect(awaitQuitCapture("main", NONE, NO_SAVES, log)).resolves.toBe(true);
    expect(order).toEqual([
      `listen:${QUIT_CAPTURE_FINISHED_EVENT}`,
      `emit:${QUIT_WINDOW_RESOLVED_EVENT}`,
    ]);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("reports discarded tabs and the text each saved tab was saved with", async () => {
    rustAnswers({ label: "doc-1", proceed: true });
    const settled = new Map([["t2", "# 标题\n\n已保存。"]]);
    await awaitQuitCapture("doc-1", new Set(["t1"]), settled, log);
    expect(emit).toHaveBeenCalledWith(QUIT_WINDOW_RESOLVED_EVENT, {
      label: "doc-1",
      discardedTabIds: ["t1"],
      settled: [{ tabId: "t2", content: "# 标题\n\n已保存。" }],
    });
  });

  it("stays open when the quit was cancelled", async () => {
    rustAnswers({ label: "main", proceed: false });
    await expect(awaitQuitCapture("main", NONE, NO_SAVES, log)).resolves.toBe(false);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("ignores answers for other windows and malformed answers", async () => {
    rustAnswers(null);
    let settledWith: boolean | null = null;
    const waiting = awaitQuitCapture("main", NONE, NO_SAVES, log).then((v) => {
      settledWith = v;
    });
    await vi.waitFor(() => expect(emit).toHaveBeenCalled());
    answerHandler?.({ payload: { label: "doc-1", proceed: true } });
    answerHandler?.({ payload: { label: "main", proceed: "yes" } });
    answerHandler?.({ payload: null });
    await Promise.resolve();
    expect(settledWith).toBeNull();
    answerHandler?.({ payload: { label: "main", proceed: true } });
    await waiting;
    expect(settledWith).toBe(true);
  });

  it("closes without the capture when the report cannot be sent", async () => {
    emit.mockRejectedValue(new Error("ipc down"));
    await expect(awaitQuitCapture("main", NONE, NO_SAVES, log)).resolves.toBe(true);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("closes without the capture when the answer cannot be listened for", async () => {
    vi.mocked(listen).mockRejectedValue(new Error("no event plugin"));
    await expect(awaitQuitCapture("main", NONE, NO_SAVES, log)).resolves.toBe(true);
    expect(emit).not.toHaveBeenCalled();
  });
});
