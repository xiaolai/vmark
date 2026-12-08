/**
 * The markdown split preview's editor, for Go to Line only.
 *
 * The preview is read-only and must not register as the active WYSIWYG
 * editor (formatting targets the source pane). Go to Line still has to
 * act on it when it is the surface the user is looking at.
 *
 * @coordinates-with hooks/useFocusedPaneTiptapRegistration.ts — binds the preview
 * @module services/editor/splitPreviewEditor
 */

import type { Editor as TiptapEditor } from "@tiptap/core";

let current: TiptapEditor | null = null;

/** Remember the live split preview, or clear it when the preview unmounts. */
export function bindSplitPreviewEditor(editor: TiptapEditor | null): void {
  current = editor;
}

/** The preview editor, or null when none is mounted or it has been destroyed. */
export function splitPreviewEditor(): TiptapEditor | null {
  if (current?.isDestroyed) current = null;
  return current;
}
