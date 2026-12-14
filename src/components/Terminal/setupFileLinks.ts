/**
 * setupFileLinks
 *
 * Purpose: Registers a file-link provider on an xterm.js Terminal. When the
 * user clicks a detected file path in terminal output, the file is opened
 * as a new editor tab — guarded by a 10MB size cap to avoid stalling the UI.
 * A parsed `:line` suffix is carried through as a pending nav so the editor
 * scrolls to that line on mount, reusing the Find-in-Files bridge.
 *
 * Key decisions:
 *   - File size is checked via `stat()` before reading; oversized files are
 *     rejected and the limit is reported back into the terminal as a yellow
 *     ANSI message so the user knows why nothing happened.
 *   - `stat()` failures (permission denied, missing) surface to the user
 *     via the same ANSI channel — fail loud, never silent.
 *   - `stat` comes through a dynamic import of the fs plugin; the text itself
 *     through `readDocumentText`, the one reader that keeps a file's BOM and
 *     refuses UTF-16/UTF-32 (its message reaches the terminal like any other
 *     read failure).
 *   - A path already open in this window activates its existing tab and only
 *     carries the line nav. It never re-reads disk (which would discard edits)
 *     and never re-applies the read-only default (which would undo an F10
 *     unlock). This is checked twice — before the read and again after it
 *     resolves — because two rapid clicks can both pass the first check before
 *     either read lands, leaving the later completion to reuse a tab that now
 *     exists.
 *
 * @coordinates-with createTerminalInstance.ts — sole caller
 * @coordinates-with fileLinkProvider.ts — link-detection logic
 * @module components/Terminal/setupFileLinks
 */
import type { Terminal } from "@xterm/xterm";
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { getCurrentWindowLabel } from "@/services/persistence/workspaceStorage";
import { createFileLinkProvider } from "./fileLinkProvider";
import { setPendingContentSearchNav } from "@/services/navigation/contentSearchNavigation";
import { terminalLog } from "@/utils/debug";
import { errorMessage } from "@/utils/errorMessage";
import { readDocumentText } from "@/services/files/readDocumentText";
import { applyOpenReadOnlyDefault } from "@/services/navigation/openReadOnlyDefault";

const MAX_FILE_LINK_SIZE = 10 * 1024 * 1024; // 10 MB

/** Activate an already-open tab and carry the parsed `:line` nav — nothing else. */
function activateOpenTab(windowLabel: string, tabId: string, line: number | undefined): void {
  useTabStore.getState().setActiveTab(windowLabel, tabId);
  if (line && line > 0) {
    setPendingContentSearchNav(tabId, line, "");
  }
}

/** Attach the file-link provider to a Terminal. `getCwd` supplies the shell's
 *  live cwd (OSC 7) so relative paths resolve against it. */
export function setupFileLinks(term: Terminal, getCwd?: () => string | null): void {
  term.registerLinkProvider(createFileLinkProvider(term, (filePath, line) => {
    import("@tauri-apps/plugin-fs").then(async ({ stat }) => {
      try {
        const info = await stat(filePath);
        if (info.size > MAX_FILE_LINK_SIZE) {
          const sizeMb = Math.round(info.size / 1024 / 1024);
          terminalLog("File too large to open in editor:", filePath, `(${sizeMb}MB)`);
          term.writeln(`\x1b[33m[File too large: ${sizeMb}MB, max 10MB]\x1b[0m`);
          return;
        }
      } catch (error: unknown) {
        const message = errorMessage(error);
        terminalLog("stat failed for file link:", filePath, message);
        term.writeln(`\x1b[33m[Cannot open file: ${message}]\x1b[0m`);
        return;
      }
      const windowLabel = getCurrentWindowLabel();
      // `createTab` deduplicates by normalized path and returns the existing
      // tab, so opening an already-open file must be handled BEFORE reading:
      // re-ingesting would discard edits made in this tab, and re-applying the
      // read-only default would flip a tab the user explicitly unlocked (F10).
      // Activate it and carry the line nav; leave its content and lock alone.
      // This fast path also spares the disk read when the tab is already open.
      const existing = useTabStore.getState().findTabByPath(windowLabel, filePath);
      if (existing) {
        activateOpenTab(windowLabel, existing.id, line);
        return;
      }
      readDocumentText(filePath).then((content) => {
        // Re-check after the read: a concurrent click may have created this
        // tab while the read was in flight. `createTab` would dedupe to it,
        // but the ingest below would then overwrite edits made since and the
        // read-only default would re-lock a tab the user unlocked (F10).
        const opened = useTabStore.getState().findTabByPath(windowLabel, filePath);
        if (opened) {
          activateOpenTab(windowLabel, opened.id, line);
          return;
        }
        const tabId = useTabStore.getState().createTab(windowLabel, filePath);
        useDocumentStore.getState().ingestExternalContent(tabId, content, "disk-open", { filePath });
        applyOpenReadOnlyDefault(tabId, filePath);
        // Jump to the parsed line. Empty query → scroll only, no FindBar.
        // The Source/WYSIWYG editor consumes this pending nav on mount.
        if (line && line > 0) {
          setPendingContentSearchNav(tabId, line, "");
        }
      }).catch((error: unknown) => {
        const message = errorMessage(error);
        terminalLog("File not readable:", message);
        term.writeln(`\x1b[33m[Cannot open file: ${message}]\x1b[0m`);
      });
    /* v8 ignore start -- @preserve reason: dynamic import of a vi.mock'd module always resolves in tests; the import-failure catch is only reachable in production when the plugin binary is missing */
    }).catch((error: unknown) => {
      terminalLog(
        "Failed to load fs plugin:",
        errorMessage(error),
      );
    });
    /* v8 ignore stop */
  }, getCwd));
}
