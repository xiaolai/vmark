/**
 * Editor Width Frame
 *
 * Purpose: Wraps the WYSIWYG editor column with focusable left/right resize
 *   separators and a transient width readout pill shown during a drag.
 *
 * Key decisions:
 *   - The frame owns the column's `max-width: var(--editor-width)` so the
 *     handles sit on the centered column's exact outer edges.
 *   - The handles are visually quiet at rest and reveal a guide on hover,
 *     focus or active drag; keyboard arrows adjust width (Shift = larger step)
 *     and double-click resets to the default / toggles Unlimited.
 *   - `aria-valuetext` and the readout spell out Unlimited instead of "0em".
 *   - Hidden frames (keep-alive Source mode) hide the handles with them.
 *
 * @coordinates-with components/Editor/useEditorWidthResize.ts — resize handlers
 * @coordinates-with lib/formats/adapters/markdownSurface.tsx — mounts the frame
 * @coordinates-with components/Editor/EditorWidthFrame.css — frame and handle styles
 * @module components/Editor/EditorWidthFrame
 */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  MAX_EDITOR_WIDTH_EM,
  MIN_EDITOR_WIDTH_EM,
  useEditorWidthResize,
  type EditorWidthSide,
} from "./useEditorWidthResize";
import "./EditorWidthFrame.css";

interface EditorWidthFrameProps {
  children: ReactNode;
  /** Hide the whole frame while a keep-alive WYSIWYG editor is inactive. */
  hidden?: boolean;
}

export function EditorWidthFrame({ children, hidden }: EditorWidthFrameProps) {
  const { t } = useTranslation("editor");
  const editorWidth = useSettingsStore((s) => s.appearance.editorWidth);
  const { handleResizeStart, handleResizeKeyDown, handleDoubleClick, liveWidth } =
    useEditorWidthResize();
  const shownWidth = liveWidth ?? editorWidth;
  const unlimited = t("editorWidth.unlimited");
  const valueText = shownWidth === 0 ? unlimited : `${shownWidth}em`;
  const dragging = liveWidth !== null;

  const handleProps = (side: EditorWidthSide) => ({
    role: "separator" as const,
    "aria-orientation": "vertical" as const,
    "aria-label": t("editorWidth.resize"),
    "aria-valuemin": MIN_EDITOR_WIDTH_EM,
    "aria-valuemax": MAX_EDITOR_WIDTH_EM,
    "aria-valuenow": shownWidth,
    "aria-valuetext": valueText,
    tabIndex: 0,
    className: `editor-width-resize-handle editor-width-resize-handle--${side}`,
    "data-side": side,
    "data-dragging": dragging ? "true" : undefined,
    onMouseDown: (e: React.MouseEvent<HTMLDivElement>) =>
      handleResizeStart(side, e),
    onKeyDown: handleResizeKeyDown,
    onDoubleClick: handleDoubleClick,
  });

  return (
    <div
      className="editor-width-frame"
      style={hidden ? { display: "none" } : undefined}
    >
      <div {...handleProps("left")} />
      {children}
      <div {...handleProps("right")} />
      {dragging && (
        <div
          className="editor-width-frame__readout"
          role="status"
          aria-live="polite"
        >
          {liveWidth === 0 ? unlimited : `${liveWidth}em`}
        </div>
      )}
    </div>
  );
}
