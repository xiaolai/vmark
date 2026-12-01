/**
 * Quit Capture Barrier — the window side of hot exit on an ordinary quit.
 *
 * Purpose: during a quit, a window whose documents are all resolved tells
 * Rust so (`quit:window-resolved`, with what it discarded and what it saved)
 * and waits for `quit:capture-finished` before closing. Rust captures the
 * whole session once every quitting window is waiting, so the next launch
 * restores it.
 *
 * Key decisions:
 *   - The answer listener is registered BEFORE the window reports ready: Rust
 *     can answer at once (this window was the last one it waited for).
 *   - `proceed: false` means the quit was cancelled (another window's prompt
 *     was cancelled, or no quit is running any more): the window stays open.
 *   - A barrier that cannot be reached (listen or emit fails) never holds the
 *     window: every document is already saved or deliberately discarded, so
 *     only the session layout is at stake. Logged, then the close proceeds;
 *     Rust stops waiting for the window once it is gone.
 *
 * @coordinates-with src-tauri/src/hot_exit/quit_capture.rs — the barrier and the capture
 * @coordinates-with windowCloseFlow.ts — waits here at finalize, after every prompt
 * @module services/windowClose/quitCaptureBarrier
 */

import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { safeUnlisten } from "@/utils/safeUnlisten";

type CloseLog = (label: string, ...args: unknown[]) => void;

/** Webview → Rust: this window's documents are resolved; it waits for the capture. */
export const QUIT_WINDOW_RESOLVED_EVENT = "quit:window-resolved";
/** Rust → webview: `{ label, proceed }` — close now, or stay open. */
export const QUIT_CAPTURE_FINISHED_EVENT = "quit:capture-finished";

/** The answer, or `null` for a payload of any other shape. */
function readAnswer(payload: unknown): { label: string; proceed: boolean } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { label, proceed } = payload as Record<string, unknown>;
  return typeof label === "string" && typeof proceed === "boolean" ? { label, proceed } : null;
}

/**
 * Report this window resolved and wait until Rust has captured the session.
 * `discarded` are the tabs the user chose not to save; `settled` maps each
 * tab saved during the close to the text that was saved. Resolves `true` to
 * close, `false` when the quit was cancelled and the window must stay open.
 */
export async function awaitQuitCapture(
  windowLabel: string,
  discarded: ReadonlySet<string>,
  settled: ReadonlyMap<string, string>,
  log: CloseLog
): Promise<boolean> {
  let answer: (proceed: boolean) => void = () => {};
  const answered = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  let unlisten: UnlistenFn | null = null;
  try {
    unlisten = await listen<unknown>(QUIT_CAPTURE_FINISHED_EVENT, (event) => {
      const reply = readAnswer(event.payload);
      if (reply?.label === windowLabel) answer(reply.proceed);
    });
    log(windowLabel, "documents resolved — waiting for the quit session capture");
    await getCurrentWebviewWindow().emit(QUIT_WINDOW_RESOLVED_EVENT, {
      label: windowLabel,
      discardedTabIds: [...discarded],
      settled: [...settled].map(([tabId, content]) => ({ tabId, content })),
    });
    const proceed = await answered;
    log(windowLabel, proceed ? "quit session captured" : "quit cancelled at the capture barrier");
    return proceed;
  } catch (error) {
    log(windowLabel, "quit capture barrier unreachable — closing without it:", error);
    return true;
  } finally {
    if (unlisten) safeUnlisten(unlisten);
  }
}
