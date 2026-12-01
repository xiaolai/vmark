/**
 * Source Wiki Link Popup Actions
 *
 * Actions for wiki link editing in Source mode (CodeMirror 6).
 * Handles save, open, copy, and remove operations.
 *
 * @module plugins/sourceWikiLinkPopup/sourceWikiLinkActions
 */

import type { EditorView } from "@codemirror/view";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import type { StoreApi } from "@/plugins/shared/types";
import type { WikiLinkPopupState } from "@/plugins/shared/popupPorts";

/** The popup state these actions read — injected, never imported (ADR-015). */
type Store = StoreApi<WikiLinkPopupState>;
import { hostLinks } from "@/plugins/shared/hostLinks";
import { hostDocument } from "@/plugins/shared/hostDocument";
import { runOrQueueCodeMirrorAction } from "@/utils/imeGuard";
import { sourcePopupWarn, sourceActionError } from "@/utils/debug";
import { resolveWikiLinkPath } from "@/plugins/wikiLinkPopup/wikiLinkPaths";

/**
 * Build wiki link markdown syntax.
 * [[target]] or [[target|alias]]
 */
function buildWikiLinkMarkdown(target: string, alias: string): string {
  if (alias && alias !== target) {
    return `[[${target}|${alias}]]`;
  }
  return `[[${target}]]`;
}

function findWikiLinkAtPos(
  view: EditorView,
  pos: number
): { from: number; to: number; target: string; alias: string } | null {
  const doc = view.state.doc;
  const line = doc.lineAt(pos);
  const lineText = line.text;
  const lineStart = line.from;
  const wikiLinkRegex = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

  let match;
  while ((match = wikiLinkRegex.exec(lineText)) !== null) {
    const matchStart = lineStart + match.index;
    const matchEnd = matchStart + match[0].length;
    /* v8 ignore next -- @preserve reason: wiki link not at cursor position loop iteration not tested */
    if (pos >= matchStart && pos <= matchEnd) {
      return {
        from: matchStart,
        to: matchEnd,
        target: match[1],
        alias: match[2] || "",
      };
    }
  }

  return null;
}

function getWikiLinkRange(view: EditorView, store: Store) {
  const { nodePos } = store.getState();
  if (nodePos === null) return null;
  return findWikiLinkAtPos(view, nodePos);
}

/**
 * Save wiki link changes to the document.
 * Replaces the current wiki link markdown with updated values.
 */
export function saveWikiLinkChanges(view: EditorView, store: Store): void {
  const state = store.getState();
  const { target } = state;
  const range = getWikiLinkRange(view, store);
  if (!range) {
    return;
  }

  const newMarkdown = buildWikiLinkMarkdown(target, range.alias);

  runOrQueueCodeMirrorAction(view, () => {
    view.dispatch({
      changes: {
        from: range.from,
        to: range.to,
        insert: newMarkdown,
      },
    });
  });
}

/**
 * Open the linked file in the editor.
 */
export async function openWikiLink(store: Store): Promise<void> {
  const { target } = store.getState();
  if (!target) return;

  const rootPath = hostDocument.workspaceRoot();
  const filePath = resolveWikiLinkPath(target, rootPath);

  /* v8 ignore next -- @preserve reason: unresolvable wiki link path not tested */
  if (!filePath) {
    sourcePopupWarn("Cannot resolve wiki link target:", target);
    return;
  }

  try {
    await hostLinks.openFileInCurrentWindow(filePath);
    store.getState().closePopup();
  } catch (error) {
    sourceActionError("Failed to open file:", error);
  }
}

/**
 * Copy wiki link target to clipboard.
 */
export async function copyWikiLinkTarget(store: Store): Promise<void> {
  const { target } = store.getState();

  if (!target) {
    return;
  }

  try {
    await writeText(target);
  } catch (error) {
    sourceActionError("Copy failed:", error);
  }
}

/**
 * Remove wiki link from the document.
 * Removes the wiki link syntax but keeps the display text (alias or target).
 */
export function removeWikiLink(view: EditorView, store: Store): void {
  const range = getWikiLinkRange(view, store);
  if (!range) {
    return;
  }

  // Replace with just the display text (alias if present, otherwise target)
  const displayText = range.alias || range.target;

  runOrQueueCodeMirrorAction(view, () => {
    view.dispatch({
      changes: {
        from: range.from,
        to: range.to,
        insert: displayText,
      },
    });
  });
}
