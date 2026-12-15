/**
 * Editor Width Resize Hook
 *
 * Purpose: Drag and keyboard resize handlers for the WYSIWYG editor column's
 *   left/right edges. Paints `--editor-width` live during a drag and commits
 *   the snapped em value to `appearance.editorWidth` once when the gesture
 *   ends.
 *
 * Key decisions:
 *   - The column is centered by `.editor-content`, so dragging one edge by Δ
 *     changes the total width by 2×Δ — the dragged edge tracks the cursor 1:1.
 *   - A drag paints `--editor-width` on `documentElement` directly (the same
 *     property `useTheme` writes) and writes the store only on release, blur,
 *     supersede or unmount — never per mousemove.
 *   - Drag start measures the rendered `.tiptap-editor` width rather than
 *     trusting the stored em value: Unlimited (0) has no em width, and on a
 *     narrow window the stored width can exceed the container.
 *   - `editorWidth === 0` is Unlimited. Dragging out to within
 *     `UNLIMITED_SNAP_PX` of the container snaps to 0; any finite width is
 *     clamped to [MIN_EDITOR_WIDTH_EM, MAX_EDITOR_WIDTH_EM] and snapped to
 *     `EDITOR_WIDTH_SNAP_EM`.
 *   - Double-click resets a custom width to the default 50em; on the default
 *     it toggles Unlimited, so the same gesture reaches both.
 *   - Document listener lifetime belongs to `useDocumentDrag`.
 *
 * @coordinates-with components/Editor/EditorWidthFrame.tsx — renders the handles
 * @coordinates-with stores/settingsStore.ts — reads/writes appearance.editorWidth
 * @coordinates-with hooks/useTheme.ts — writes --editor-width from the setting
 * @module components/Editor/useEditorWidthResize
 */

import { useCallback, useState } from "react";
import { useDocumentDrag } from "@/hooks/useDocumentDrag";
import { useSettingsStore } from "@/stores/settingsStore";

/** Lower bound in em — prevents collapsing the editor into a sliver. */
export const MIN_EDITOR_WIDTH_EM = 24;
/** Upper bound in em — matches `CLAMP_RANGES.appearance.editorWidth`. */
export const MAX_EDITOR_WIDTH_EM = 200;
/** Double-click reset target. */
export const DEFAULT_EDITOR_WIDTH_EM = 50;
/** Em granularity committed to the store. */
export const EDITOR_WIDTH_SNAP_EM = 1;
/** How close to the container edge a drag must get to snap to Unlimited. */
export const UNLIMITED_SNAP_PX = 12;
/** Keyboard resize step per arrow press, in em. */
export const KEYBOARD_STEP_EM = 1;
/** Larger keyboard step when Shift is held, in em. */
export const KEYBOARD_STEP_LARGE_EM = 5;

const FALLBACK_FONT_SIZE = 18;

export type EditorWidthSide = "left" | "right";

/** Result of resolving a raw pixel width: the committed em value and the
 *  precise CSS width used while the pointer is still moving. */
interface EditorWidthTarget {
  /** 0 means Unlimited. */
  em: number;
  /** Value for `--editor-width` during the live drag. */
  cssWidth: string;
}

function safeFontSize(fontSize: number): number {
  return fontSize > 0 ? fontSize : FALLBACK_FONT_SIZE;
}

function snapEm(em: number): number {
  return (
    Math.round(em / EDITOR_WIDTH_SNAP_EM) * EDITOR_WIDTH_SNAP_EM
  );
}

/**
 * Resolve a raw pixel width to a snapped em setting (or Unlimited) plus the
 * unsnapped CSS value that keeps the dragged edge under the cursor.
 */
export function resolveEditorWidth(
  rawPx: number,
  containerPx: number,
  fontSize: number,
): EditorWidthTarget {
  const font = safeFontSize(fontSize);
  if (containerPx > 0 && rawPx >= containerPx - UNLIMITED_SNAP_PX) {
    return { em: 0, cssWidth: "none" };
  }
  const minPx = MIN_EDITOR_WIDTH_EM * font;
  const maxPx = MAX_EDITOR_WIDTH_EM * font;
  const floorPx = containerPx > 0 ? Math.min(minPx, containerPx) : minPx;
  const clampedPx = Math.min(maxPx, Math.max(floorPx, rawPx));
  const snapped = Math.min(
    MAX_EDITOR_WIDTH_EM,
    Math.max(MIN_EDITOR_WIDTH_EM, snapEm(clampedPx / font)),
  );
  return {
    em: snapped,
    cssWidth: `${(clampedPx / font).toFixed(2)}em`,
  };
}

/**
 * One keyboard step in em. Unlimited narrows out of the rendered width and
 * ignores widen presses (it is already the widest state); an unmeasurable
 * rendered width falls back to the default.
 */
export function stepEditorWidth(
  currentEm: number,
  deltaEm: number,
  renderedEm: number,
): number {
  if (currentEm === 0 && deltaEm > 0) return 0;
  const base =
    currentEm > 0
      ? currentEm
      : renderedEm > 0
        ? renderedEm
        : DEFAULT_EDITOR_WIDTH_EM;
  const next = base + deltaEm;
  return Math.min(
    MAX_EDITOR_WIDTH_EM,
    Math.max(MIN_EDITOR_WIDTH_EM, snapEm(next)),
  );
}

function applyEditorWidthVar(em: number): void {
  document.documentElement.style.setProperty(
    "--editor-width",
    em > 0 ? `${em}em` : "none",
  );
}

function measureEditor(handle: HTMLElement | null | undefined): {
  renderedPx: number;
  containerPx: number;
} {
  if (!handle || typeof handle.closest !== "function") {
    return { renderedPx: 0, containerPx: 0 };
  }
  const frame = handle.closest<HTMLElement>(".editor-width-frame");
  const editor = frame?.querySelector<HTMLElement>(".tiptap-editor") ?? null;
  const content = handle.closest<HTMLElement>(".editor-content");
  const renderedPx = editor?.getBoundingClientRect().width ?? 0;
  const containerPx = content
    ? content.clientWidth || content.getBoundingClientRect().width
    : 0;
  return { renderedPx, containerPx };
}

/** React state for the live readout (em, 0 = Unlimited; null when idle). */
export function useEditorWidthResize() {
  const drag = useDocumentDrag();
  const [liveWidth, setLiveWidth] = useState<number | null>(null);

  const handleResizeStart = useCallback(
    (side: EditorWidthSide, e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      drag.stop();

      const appearance = useSettingsStore.getState().appearance;
      const fontSize = safeFontSize(appearance.fontSize);
      const { renderedPx, containerPx } = measureEditor(e.currentTarget);
      const startWidthPx =
        renderedPx > 0
          ? renderedPx
          : appearance.editorWidth > 0
            ? appearance.editorWidth * fontSize
            : containerPx;
      // A missing container stays 0: resolveEditorWidth then skips the
      // container-edge Unlimited snap rather than snapping against startWidth.
      const container = containerPx;
      const startX = e.clientX;
      const sign = side === "right" ? 1 : -1;
      let liveEm: number | null = null;
      let liveCss = "";

      drag.start({
        cursor: "col-resize",
        onMove: (move) => {
          const rawPx = startWidthPx + 2 * sign * (move.clientX - startX);
          const target = resolveEditorWidth(rawPx, container, fontSize);
          if (target.em === liveEm && target.cssWidth === liveCss) return;
          liveEm = target.em;
          liveCss = target.cssWidth;
          document.documentElement.style.setProperty(
            "--editor-width",
            target.cssWidth,
          );
          setLiveWidth(target.em);
        },
        onEnd: (reason) => {
          if (reason !== "unmount") setLiveWidth(null);
          if (liveEm === null) return;
          applyEditorWidthVar(liveEm);
          useSettingsStore
            .getState()
            .updateAppearanceSetting("editorWidth", liveEm);
        },
      });
    },
    [drag],
  );

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      let direction: number;
      if (e.key === "ArrowRight") direction = 1;
      else if (e.key === "ArrowLeft") direction = -1;
      else return;

      e.preventDefault();
      const appearance = useSettingsStore.getState().appearance;
      const fontSize = safeFontSize(appearance.fontSize);
      const { renderedPx } = measureEditor(e.currentTarget);
      const renderedEm =
        renderedPx > 0
          ? snapEm(renderedPx / fontSize)
          : 0;
      const step = e.shiftKey ? KEYBOARD_STEP_LARGE_EM : KEYBOARD_STEP_EM;
      const next = stepEditorWidth(
        appearance.editorWidth,
        direction * step,
        renderedEm,
      );
      if (next === appearance.editorWidth) return;
      applyEditorWidthVar(next);
      useSettingsStore
        .getState()
        .updateAppearanceSetting("editorWidth", next);
    },
    [],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      const current = useSettingsStore.getState().appearance.editorWidth;
      const next =
        current === DEFAULT_EDITOR_WIDTH_EM ? 0 : DEFAULT_EDITOR_WIDTH_EM;
      applyEditorWidthVar(next);
      useSettingsStore
        .getState()
        .updateAppearanceSetting("editorWidth", next);
    },
    [],
  );

  return {
    handleResizeStart,
    handleResizeKeyDown,
    handleDoubleClick,
    liveWidth,
  };
}
