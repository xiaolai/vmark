/**
 * Purpose: the editor-action executor a plugin's keymaps, toolbar and node
 * views hand an action to.
 *
 * A key chord, a toolbar click and a node view's "edit source" button all
 * end in the same place: the app's guarded executor
 * (`services/editor/runEditorAction.ts`, `editorActionDispatch.ts`), which
 * resolves the surface, enforces the format and read-only gates, queues the
 * action behind an IME composition and retries until the editor mounts. It
 * also owns unified undo/redo across mode switches. Every one of those reads
 * the app's stores, so a plugin names the action and this seam carries it to
 * the host, which acts in the CURRENT window.
 *
 * Action ids cross as plain strings: `plugins/shared` cannot depend on
 * `plugins/actions`, so callers keep their typed `ActionId` / `AdapterAction`
 * at their own call sites and the host's executor refuses an unknown id.
 *
 * Defaults do NOTHING: a plugin lifted out of this repo has no executor.
 * `undo` and `redo` answer false, so a key chord is left to the next handler
 * (ProseMirror's own history) instead of being swallowed.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @module plugins/shared/hostEditorActions
 */

/** Which editing surface an adapter action targets. */
type EditorActionSurface = "wysiwyg" | "source";

/** What a plugin can ask the host's executor to do. */
export interface HostEditorActions {
  /** Run `actionId` (with its `params`, if any) in the current window. */
  run: (actionId: string, params?: Record<string, unknown>) => void;
  /** Dispatch a toolbar-vocabulary action to `surface` in the current window. */
  dispatch: (action: string, surface: EditorActionSurface) => void;
  /** Unified undo in the current window; true when it handled the chord. */
  undo: () => boolean;
  /** Unified redo in the current window; true when it handled the chord. */
  redo: () => boolean;
  /** Switch the current window between Source and WYSIWYG, checkpointing first. */
  toggleSourceMode: () => void;
}

/** No executor — every request is dropped, and undo/redo decline the chord. */
const DEFAULTS: HostEditorActions = {
  run: () => {},
  dispatch: () => {},
  undo: () => false,
  redo: () => false,
  toggleSourceMode: () => {},
};

let bound: HostEditorActions = DEFAULTS;

/** Bind the host's executor. Called once, at app startup. */
export function bindHostEditorActions(actions: Partial<HostEditorActions>): void {
  bound = { ...DEFAULTS, ...actions };
}

/** Restore defaults. Tests only. */
export function resetHostEditorActions(): void {
  bound = DEFAULTS;
}

/** The bound executor, read through accessors so it is never captured stale. */
export const hostEditorActions: HostEditorActions = {
  run: (actionId, params) => bound.run(actionId, params),
  dispatch: (action, surface) => bound.dispatch(action, surface),
  undo: () => bound.undo(),
  redo: () => bound.redo(),
  toggleSourceMode: () => bound.toggleSourceMode(),
};
