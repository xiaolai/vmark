/**
 * Purpose: Editor keymap extension for WYSIWYG mode.
 * Composes shortcut bindings from grouped command modules and registers
 * them as a ProseMirror plugin that auto-rebuilds when shortcuts change.
 *
 * Exports:
 * - buildEditorKeymapBindings: Build the full keymap bindings record
 * - editorKeymapExtension: Tiptap Extension wrapping the keymap plugin
 * - expandedToggleMarkTiptap: Re-export for external consumers
 * @coordinates-with plugins/shared/ — hostShortcuts (chords), hostPopups (Escape)
 * @coordinates-with editorPlugins/keymapUtils.ts (binding helpers)
 * @coordinates-with plugins/shared/hostEditorActions.ts (executor for editor.* actions, unified undo/redo)
 * @coordinates-with editorPlugins/linkCommands.ts (unlink shortcut — no editor.* command)
 * @module plugins/editorPlugins.tiptap
 */

import { Extension } from "@tiptap/core";
import { keydownHandler } from "@tiptap/pm/keymap";
import { Plugin, PluginKey, type Command, type EditorState } from "@tiptap/pm/state";
import { hostPopups } from "@/plugins/shared/hostPopups";
import { hostShortcuts } from "@/plugins/shared/hostShortcuts";
import {
  openSourcePeekInline,
  revertAndCloseSourcePeek,
  isSourcePeekOpen,
} from "@/plugins/sourcePeekInline";
import { guardProseMirrorCommand } from "@/utils/imeGuard";
import { isMacPlatform } from "@/utils/shortcutMatch";
import { UNDO_CHORD, redoChords } from "@/utils/keybinding/undoRedoChords";
import { expandedToggleMark } from "@/plugins/editorPlugins/expandedToggleMark";
import { triggerPastePlainText } from "@/plugins/markdownPaste/tiptap";
import { hostEditorActions } from "@/plugins/shared/hostEditorActions";
import type { ActionId } from "@/plugins/actions/types";
/** The seam carries strings; typing the id here makes an unknown action a compile error. */
const runAction = (id: ActionId): void => hostEditorActions.run(id);

import {
  escapeMarkBoundary,
  collapseNonEmptySelection,
  bindIfKey,
  wrapWithMultiSelectionGuard,
} from "./editorPlugins/keymapUtils";
import { handleUnlinkShortcut } from "./editorPlugins/linkCommands";

const editorKeymapPluginKey = new PluginKey("editorKeymaps");

export function buildEditorKeymapBindings(): Record<string, Command> {
  const bindings: Record<string, Command> = {};

  // Note: toggleSidebar and sourceMode toggles are handled by the useViewShortcuts
  // hook at window level (scope: "global"), NOT here — binding them in the TipTap
  // keymap too would double-toggle when both the keymap and the window handler
  // fire on the same keypress.

  // --- Inline mark formatting ---
  // Each binding keeps its multi-selection guard but routes the terminal action
  // through the shared editor executor (hostEditorActions) — the SAME path the menu
  // uses (IME queue, read-only re-validation, isActionExecutable gate). NOT
  // executeCommand: that applies the palette actionAvailability gate, which is
  // stricter and would drop keyboard formatting the executor accepts.
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("bold"),
    wrapWithMultiSelectionGuard("bold", () => {
      runAction("bold");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("italic"),
    wrapWithMultiSelectionGuard("italic", () => {
      runAction("italic");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("code"),
    wrapWithMultiSelectionGuard("code", () => {
      runAction("code");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("strikethrough"),
    wrapWithMultiSelectionGuard("strikethrough", () => {
      runAction("strikethrough");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("underline"),
    wrapWithMultiSelectionGuard("underline", () => {
      runAction("underline");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("highlight"),
    wrapWithMultiSelectionGuard("highlight", () => {
      runAction("highlight");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("subscript"),
    wrapWithMultiSelectionGuard("subscript", () => {
      runAction("subscript");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("superscript"),
    wrapWithMultiSelectionGuard("superscript", () => {
      runAction("superscript");
      return true;
    })
  );

  // --- Link shortcuts ---
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("link"),
    wrapWithMultiSelectionGuard("link", () => {
      runAction("link");
      return true;
    })
  );
  // unlink has no editor.* command (executor gap) — keep the direct handler.
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("unlink"),
    wrapWithMultiSelectionGuard("unlink", (_state, _dispatch, view) => {
      /* v8 ignore next -- @preserve wrapWithMultiSelectionGuard already guards !view above */
      if (!view) return false;
      return handleUnlinkShortcut(view);
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("wikiLink"),
    wrapWithMultiSelectionGuard("wikiLink", () => {
      runAction("wikiLink");
      return true;
    })
  );
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("bookmarkLink"),
    wrapWithMultiSelectionGuard("bookmarkLink", () => {
      runAction("bookmark");
      return true;
    })
  );

  // --- Inline math ---
  bindIfKey(
    bindings,
    hostShortcuts.getShortcut("inlineMath"),
    wrapWithMultiSelectionGuard("inlineMath", () => {
      runAction("insertInlineMath");
      return true;
    })
  );

  // --- Paste / Insert ---
  bindIfKey(bindings, hostShortcuts.getShortcut("pastePlainText"), (_state, _dispatch, view) => {
    if (!view) return false;
    void triggerPastePlainText(view);
    return true;
  });

  // Insert image — route through the executor. `editor.insertImage` runs the
  // same "insertImage" executor path the menu:image event maps to.
  bindIfKey(bindings, hostShortcuts.getShortcut("insertImage"), () => {
    runAction("insertImage");
    return true;
  });

  // Blockquote toggle — route through the executor. The wysiwyg adapter's
  // toggleBlockquote handles the list-wrapping / full-unwrap logic identically.
  bindIfKey(bindings, hostShortcuts.getShortcut("blockquote"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("blockquote");
    return true;
  });

  // --- Source peek ---
  bindIfKey(bindings, hostShortcuts.getShortcut("sourcePeek"), (_state, _dispatch, view) => {
    if (!view) return false;
    if (isSourcePeekOpen()) {
      // Close inline Source Peek with revert
      revertAndCloseSourcePeek(view);
      return true;
    }
    // Open inline Source Peek (returns false for excluded block types)
    return openSourcePeekInline(view);
  });

  // --- Escape key ---
  bindings.Escape = guardProseMirrorCommand((_state: EditorState, _dispatch, view) => {
    if (!view) return false;
    if (isSourcePeekOpen()) {
      // Close inline Source Peek with revert
      revertAndCloseSourcePeek(view);
      return true;
    }
    if (hostPopups.dismissUniversalToolbar()) return true;
    // Collapse a non-empty range (e.g. whole-doc after Cmd+A) to a cursor
    // so users can dismiss a selection without typing or clicking.
    // Skipped for multi-cursor selections — the multi-cursor keymap's own
    // Escape handler reduces them to the primary range first.
    if (collapseNonEmptySelection(view)) return true;
    return escapeMarkBoundary(view);
  });

  // --- Line operations ---
  bindIfKey(bindings, hostShortcuts.getShortcut("moveLineUp"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("moveLineUp");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("moveLineDown"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("moveLineDown");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("duplicateLine"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("duplicateLine");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("deleteLine"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("deleteLine");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("joinLines"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("joinLines");
    return true;
  });
  // Note: Sort lines are not implemented for WYSIWYG as they work on plain text lines

  // --- Text transformations ---
  bindIfKey(bindings, hostShortcuts.getShortcut("transformUppercase"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("transformUppercase");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("transformLowercase"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("transformLowercase");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("transformTitleCase"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("transformTitleCase");
    return true;
  });
  bindIfKey(bindings, hostShortcuts.getShortcut("transformToggleCase"), (_state, _dispatch, view) => {
    if (!view) return false;
    runAction("transformToggleCase");
    return true;
  });

  // --- Unified Undo/Redo ---
  // Uses unified history that works across mode switches. Chords come from the
  // single source of truth (undoRedoChords.ts) so WYSIWYG + Source can't drift;
  // Mod-y is added off-mac only (macOS reserves Cmd+Y for the AI genie picker).
  bindings[UNDO_CHORD] = guardProseMirrorCommand(() => {
    return hostEditorActions.undo();
  });
  for (const chord of redoChords(isMacPlatform())) {
    bindings[chord] = guardProseMirrorCommand(() => {
      return hostEditorActions.redo();
    });
  }

  return bindings;
}

export const editorKeymapExtension = Extension.create({
  name: "editorKeymaps",
  priority: 1000,
  addProseMirrorPlugins() {
    let handler = keydownHandler(buildEditorKeymapBindings());
    const unsubscribe = hostShortcuts.onChange(() => {
      handler = keydownHandler(buildEditorKeymapBindings());
    });

    return [
      new Plugin({
        key: editorKeymapPluginKey,
        props: {
          handleKeyDown(view, event) {
            return handler(view, event);
          },
        },
        /* v8 ignore start -- @preserve reason: ProseMirror Plugin view() lifecycle only runs inside a live Tiptap editor; not instantiated in unit tests */
        view() {
          return {
            destroy() {
              unsubscribe();
            },
          };
        },
        /* v8 ignore stop */
      }),
    ];
  },
});

export { expandedToggleMark as expandedToggleMarkTiptap };
