/**
 * Purpose: the live editor views the host has mounted.
 *
 * The only seam about the editors THEMSELVES rather than what is configured,
 * which document is open, or what chrome to show.
 *
 * It exists first for `toolbarActions`, whose whole job is to act on whichever
 * surface the user is looking at. That is ambient by nature: the toolbar is
 * app chrome mounted outside either editor, so it cannot be handed a view as
 * a parameter the way a ProseMirror plugin can.
 *
 * The defaults are EMPTY views — no editor mounted. Every caller already
 * guards on a null view (a toolbar click before the editor mounts is a real
 * case), so a standalone consumer gets a toolbar that accepts no action
 * rather than one that crashes.
 *
 * @coordinates-with services/assembly/bindHostSettings.ts — the app's binding
 * @coordinates-with plugins/toolbarActions/dispatch.ts — acts on the active WYSIWYG / Source view
 * @coordinates-with plugins/codemirror/sourceLint.ts — reads the active Source view to lint it
 * @coordinates-with plugins/codemirror/sourceCursorContext.ts — reports Source cursor context for the active view
 * @coordinates-with plugins/codemirror/editorContextMenu.ts — reports the pane a context menu opened on
 * @module plugins/shared/hostEditors
 */

/** One surface's live state. Shapes are opaque: the toolbar passes them on. */
interface HostEditorSurface {
  editorView: unknown;
  editor?: unknown;
  context?: unknown;
}

/** The editors a plugin can act on. */
export interface HostEditors {
  source: () => HostEditorSurface;
  wysiwyg: () => HostEditorSurface;
  /**
   * The source view that currently has focus, across split panes.
   *
   * Distinct from `source().editorView`: a split layout has more than one
   * CodeMirror view, and lint decorations must target the focused one.
   */
  activeSourceView: () => unknown;
  /**
   * Report the cursor context for a source view.
   *
   * A WRITE, shaped as "report" for the same reason as
   * `hostDocument.reportCursorInfo`: the plugin computes the context, the
   * host decides what to do with it.
   */
  reportSourceContext: (context: unknown, view: unknown) => void;
  /**
   * Report the source pane a context menu just opened on.
   *
   * A split layout has two CodeMirror views; the menu's Cut/Copy/Paste must
   * act on the pane the user right-clicked, not whichever one the host thinks
   * is focused. The host's clipboard commands read this override.
   */
  setContextMenuSourceView: (view: unknown) => void;
  /** Withdraw `view` as the override — only if it still is one (a newer pane may own it). */
  clearContextMenuSourceView: (view: unknown) => void;
}

const EMPTY: HostEditorSurface = { editorView: null, editor: null, context: null };

/** No editor mounted — callers already treat a null view as "not ready". */
const DEFAULTS: HostEditors = {
  source: () => EMPTY,
  wysiwyg: () => EMPTY,
  activeSourceView: () => null,
  reportSourceContext: () => {},
  setContextMenuSourceView: () => {},
  clearContextMenuSourceView: () => {},
};

let bound: HostEditors = DEFAULTS;

/** Bind the host's editors. Called once, at app startup. */
export function bindHostEditors(editors: Partial<HostEditors>): void {
  bound = { ...DEFAULTS, ...editors };
}

/** Merge additional host editor callbacks onto the current binding. */
export function patchHostEditors(editors: Partial<HostEditors>): void {
  bound = { ...bound, ...editors };
}

/** Restore defaults. Tests only. */
export function resetHostEditors(): void {
  bound = DEFAULTS;
}

/** The bound editors, read through accessors so they are never captured stale. */
export const hostEditors: HostEditors = {
  source: () => bound.source(),
  wysiwyg: () => bound.wysiwyg(),
  activeSourceView: () => bound.activeSourceView(),
  reportSourceContext: (context, view) => bound.reportSourceContext(context, view),
  setContextMenuSourceView: (view) => bound.setContextMenuSourceView(view),
  clearContextMenuSourceView: (view) => bound.clearContextMenuSourceView(view),
};
