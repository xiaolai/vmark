/**
 * Go to Line session — the open popup, the surface it was aimed at, and
 * the jump itself. The surface is captured when the popup opens, because
 * the field takes focus before the user submits.
 *
 * @coordinates-with services/editor/goToLineJump.ts — source and WYSIWYG jumps
 * @coordinates-with services/editor/goToLinePending.ts — jump waiting for Source
 * @coordinates-with services/editor/splitPreviewEditor.ts — focused split preview
 * @module services/editor/goToLineSession
 */

import type { EditorView as CodeMirrorView } from "@codemirror/view";
import type { Editor as TiptapEditor } from "@tiptap/core";
import { useEditorStore } from "@/stores/editorStore";
import { useLargeFileSessionStore } from "@/stores/documentStore";
import { selectSourceEditing } from "@/stores/selectSourceEditing";
import { useUIStore } from "@/stores/uiStore";
import { cleanupBeforeModeSwitch } from "@/services/assembly/modeSwitchCleanup";
import { toggleSourceModeWithCheckpoint } from "@/services/history/unifiedHistory";
import { getActiveTabId } from "@/services/navigation/activeDocument";
import { jumpSourceToLine, jumpWysiwygToLine, type WysiwygJump } from "./goToLineJump";
import { parseGoToLineInput } from "./goToLineParse";
import { clearPendingGoToLine, setPendingGoToLine } from "./goToLinePending";
import { splitPreviewEditor } from "./splitPreviewEditor";

export type GoToLineSurface =
  | { kind: "source"; view: CodeMirrorView | null }
  | { kind: "wysiwyg"; editor: TiptapEditor | null };

export interface GoToLineSession {
  open: boolean;
  /** Bumps on every open, including a reopen of an already-open field. */
  nonce: number;
  error: boolean;
  unmapped: boolean;
  /** The line the unmapped hint can still jump to, in Source. */
  line: number | null;
  windowLabel: string;
  surface: GoToLineSurface;
}

const INITIAL: GoToLineSession = {
  open: false,
  nonce: 0,
  error: false,
  unmapped: false,
  line: null,
  windowLabel: "main",
  surface: { kind: "wysiwyg", editor: null },
};

let session: GoToLineSession = INITIAL;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeGoToLine(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getGoToLineSession(): GoToLineSession {
  return session;
}

/** A connected Source view with a real box. `display: none` reports an empty box. */
export function sourceViewCanJump(view: CodeMirrorView | null): view is CodeMirrorView {
  if (!view) return false;
  const dom = view.dom;
  if (!dom.isConnected) return false;
  const rect = dom.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function liveEditor(editor: TiptapEditor | null | undefined): TiptapEditor | null {
  if (!editor || editor.isDestroyed) return null;
  return editor;
}

/**
 * Which surface the jump will use. A focused editor wins. Reopening the
 * popup while nothing is focused keeps the surface already captured.
 * Otherwise follow the editing surface (Source, including markdown split).
 */
function captureSurface(keep: GoToLineSurface | null): GoToLineSurface {
  const active = useEditorStore.getState().active;
  const source = active.activeSourceView;
  if (source?.hasFocus) return { kind: "source", view: source };
  const wysiwyg = liveEditor(active.activeWysiwygEditor);
  if (wysiwyg?.isFocused) return { kind: "wysiwyg", editor: wysiwyg };
  const preview = liveEditor(splitPreviewEditor());
  if (preview?.isFocused) return { kind: "wysiwyg", editor: preview };
  if (keep) return keep;
  if (selectSourceEditing(useUIStore.getState())) return { kind: "source", view: source };
  return { kind: "wysiwyg", editor: wysiwyg };
}

function sourceAlreadyShowing(windowLabel: string): boolean {
  if (useUIStore.getState().sourceMode) return true;
  const tabId = getActiveTabId(windowLabel);
  return tabId !== null && useLargeFileSessionStore.getState().isForcedSource(tabId);
}

/**
 * Remember the line and show Source if it is not already showing.
 * Returns false when there is no tab, or the mode switch was refused.
 */
function armSourceJump(windowLabel: string, line: number): boolean {
  const tabId = getActiveTabId(windowLabel);
  if (!tabId) return false;
  setPendingGoToLine(tabId, line);
  if (sourceAlreadyShowing(windowLabel)) return true;
  cleanupBeforeModeSwitch();
  toggleSourceModeWithCheckpoint(windowLabel);
  const showing = useUIStore.getState().sourceMode || useLargeFileSessionStore.getState().isForcedSource(tabId);
  if (!showing) {
    clearPendingGoToLine(tabId);
    return false;
  }
  return true;
}

function jumpOnSurface(line: number): WysiwygJump {
  const surface = session.surface;
  if (surface.kind === "source") {
    const captured = sourceViewCanJump(surface.view) ? surface.view : null;
    const current = useEditorStore.getState().active.activeSourceView;
    const view = captured ?? (sourceViewCanJump(current) ? current : null);
    if (view) {
      jumpSourceToLine(view, line);
      return "jumped";
    }
    armSourceJump(session.windowLabel, line);
    return "jumped";
  }
  const editor = liveEditor(surface.editor) ?? liveEditor(useEditorStore.getState().active.activeWysiwygEditor);
  if (!editor) {
    armSourceJump(session.windowLabel, line);
    return "jumped";
  }
  return jumpWysiwygToLine(editor.view, line);
}

/** Open the popup, or focus the existing one. Captures the focused surface first. */
export function openGoToLine(windowLabel: string): void {
  const keep = session.open ? session.surface : null;
  session = {
    open: true,
    nonce: session.nonce + 1,
    error: false,
    unmapped: false,
    line: null,
    windowLabel,
    surface: captureSurface(keep),
  };
  emit();
}

export function closeGoToLine(): void {
  if (!session.open) return;
  session = { ...session, open: false, error: false, unmapped: false, line: null };
  emit();
}

/** Submit the field. Invalid text stays open with an error; a jump closes it. */
export function submitGoToLine(raw: string): void {
  if (!session.open) return;
  const line = parseGoToLineInput(raw);
  if (line === null) {
    session = { ...session, error: true };
    emit();
    return;
  }
  if (jumpOnSurface(line) === "unmapped") {
    session = { ...session, error: false, unmapped: true, line };
    emit();
    return;
  }
  closeGoToLine();
}

/** The unmapped hint's one button: jump in Source, switching modes only when it is not already showing. */
export function confirmGoToLineInSource(): void {
  if (!session.open || session.line === null) return;
  const line = session.line;
  const current = useEditorStore.getState().active.activeSourceView;
  if (sourceViewCanJump(current)) {
    jumpSourceToLine(current, line);
    closeGoToLine();
    return;
  }
  if (!armSourceJump(session.windowLabel, line)) return;
  closeGoToLine();
}

/** Test isolation. Not part of the popup. */
export function resetGoToLineForTests(): void {
  session = { ...INITIAL, surface: { kind: "wysiwyg", editor: null } };
  emit();
}
