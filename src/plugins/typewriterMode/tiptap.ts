/**
 * Typewriter Mode Extension
 *
 * Purpose: Keeps the current editing line vertically centered in the viewport,
 * mimicking a typewriter where the paper moves instead of the cursor. Scrolls
 * the editor container after each transaction that changes the cursor position.
 *
 * Key decisions:
 *   - Skips first N updates after mount to avoid scroll jumps on document load
 *   - Owns the scroll animation in requestAnimationFrame: each frame recomputes
 *     the absolute target from the caret and moves `scrollTop` monotonically
 *     toward it. Native `behavior: "smooth"` lets WebKit retarget an in-flight
 *     animation from main-thread geometry that has not committed yet, which can
 *     stack deltas and bounce the active line; one managed tween can neither
 *     overshoot nor run two competing animations.
 *   - Only activates when typewriterMode is enabled in editorStore
 *   - Threshold check avoids tiny scroll adjustments (< 30px) while idle
 *   - Honors prefers-reduced-motion by jumping straight to the target
 *
 * @coordinates-with editorStore.ts — reads typewriterMode toggle state
 * @coordinates-with focusMode/tiptap.ts — can be used together with focus mode
 * @module plugins/typewriterMode/tiptap
 */
import { Extension } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import "./typewriter-mode.css";
import { prefersReducedMotion } from "@/utils/motion";

const typewriterPluginKey = new PluginKey("typewriterMode");

const SCROLL_THRESHOLD = 30;
const SKIP_INITIAL_UPDATES = 3;
/** Caret target line: 40% down the visible editor. */
const TARGET_POSITION = 0.4;
/** Time constant of the exponential ease-out; ~95% of the distance in ~150ms. */
const SCROLL_TIME_CONSTANT_MS = 45;
/** Stop once within this many pixels of the target so the loop terminates. */
const SCROLL_SETTLE_EPSILON = 1;
/** Frames without movement (clamped at a scroll boundary) before giving up. */
const STALLED_FRAMES_LIMIT = 2;

/**
 * Next scroll position for one animation frame.
 *
 * Moves `current` toward `target` by an exponential ease-out fraction and
 * returns a rounded position that NEVER passes `target` (monotonic, no
 * overshoot). Always advances at least 1px while more than the settle
 * epsilon remains, so an integer `scrollTop` cannot stall near the target.
 */
export function typewriterScrollStep(
  current: number,
  target: number,
  elapsedMs: number,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return target;
  const remaining = target - current;
  if (Math.abs(remaining) <= SCROLL_SETTLE_EPSILON) return target;
  const fraction = 1 - Math.exp(-Math.max(elapsedMs, 0) / SCROLL_TIME_CONSTANT_MS);
  const direction = Math.sign(remaining);
  let next = Math.round(current + remaining * fraction);
  if (next === current) next = current + direction;
  if ((target - next) * direction <= 0) return target;
  return next;
}

/** Options for the typewriter-mode extension. */
export interface TypewriterModeOptions {
  /**
   * Whether typewriter scrolling is on, asked fresh each time.
   *
   * INJECTED — a plugin reaching the app's stores cannot ship standalone
   * (ADR-015).
   */
  isEnabled: () => boolean;
}

export const typewriterModeExtension = Extension.create<TypewriterModeOptions>({
  name: "typewriterMode",
  // Off by default: scroll-locking without being asked would be hostile.
  addOptions() {
    return { isEnabled: () => false };
  },
  addProseMirrorPlugins() {
    const { isEnabled } = this.options;

    return [
      new Plugin({
        key: typewriterPluginKey,
        view: () => {
          let updateCount = 0;
          let rafId: number | null = null;
          let animating = false;
          let lastFrameTime: number | null = null;
          let stalledFrames = 0;

          const stop = () => {
            if (rafId !== null) {
              cancelAnimationFrame(rafId);
              rafId = null;
            }
            animating = false;
            lastFrameTime = null;
            stalledFrames = 0;
          };

          const frame = (view: EditorView) => (timestamp: number) => {
            rafId = null;
            if (!isEnabled()) {
              stop();
              return;
            }

            try {
              const coords = view.coordsAtPos(view.state.selection.from);
              const scrollContainer =
                (view.dom.closest(".editor-content") as HTMLElement | null) ||
                view.dom.parentElement;
              if (!scrollContainer) {
                stop();
                return;
              }

              const containerRect = scrollContainer.getBoundingClientRect();
              const targetY = containerRect.top + containerRect.height * TARGET_POSITION;
              const offset = coords.top - targetY;

              if (!animating) {
                if (Math.abs(offset) <= SCROLL_THRESHOLD) return;
                animating = true;
                lastFrameTime = null;
              }

              const current = scrollContainer.scrollTop;
              const target = Math.round(current + offset);
              const elapsed =
                lastFrameTime === null ? 16 : Math.max(timestamp - lastFrameTime, 1);
              lastFrameTime = timestamp;

              scrollContainer.scrollTop = typewriterScrollStep(
                current,
                target,
                elapsed,
                prefersReducedMotion(),
              );

              if (
                Math.abs(target - scrollContainer.scrollTop) <= SCROLL_SETTLE_EPSILON
              ) {
                scrollContainer.scrollTop = target;
                animating = false;
                lastFrameTime = null;
                stalledFrames = 0;
                return;
              }

              if (scrollContainer.scrollTop === current) {
                stalledFrames += 1;
                if (stalledFrames >= STALLED_FRAMES_LIMIT) {
                  stop();
                  return;
                }
              } else {
                stalledFrames = 0;
              }

              if (rafId === null) {
                rafId = requestAnimationFrame(frame(view));
              }
            } catch {
              // coordsAtPos can throw if the position is invalid
              stop();
            }
          };

          const schedule = (view: EditorView) => {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(frame(view));
          };

          return {
            update: (view, prevState) => {
              if (!isEnabled()) {
                stop();
                return;
              }

              if (view.state.selection.eq(prevState.selection)) return;

              updateCount++;
              if (updateCount <= SKIP_INITIAL_UPDATES) return;

              // A running animation reads the latest selection on its next
              // frame; only an idle plugin needs a new frame scheduled.
              if (!animating) schedule(view);
            },
            destroy: () => {
              stop();
            },
          };
        },
      }),
    ];
  },
});
