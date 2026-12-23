/**
 * Auto-Save Hook
 *
 * Purpose: Automatically saves dirty documents at configurable intervals —
 *   skips untitled (no filePath) documents and coordinates with manual save.
 *
 * Pipeline: Interval timer fires → iterate all tabs for window → check
 *   isDirty + hasFilePath + !isDivergent → if dirty, call saveToPath() →
 *   markAutoSaved() records both save snapshots exactly as a manual save does
 *   (an auto-save IS a save) plus the lastAutoSave timestamp
 *
 * Key decisions:
 *   - Uses saveToPath() for consistent line ending normalization + history snapshots
 *   - Checks the window "save" guard (Move To) before the cycle and before each
 *     tab save, plus each tab's save guard
 *   - Interval restarts when autoSaveInterval setting changes
 *   - Skips save if document is currently in the middle of an operation
 *   - Reentry guard prevents overlapping save cycles on slow filesystems
 *   - Re-reads doc state per tab (not a snapshot) so content is fresh before each save
 *   - Flushes the WYSIWYG editor only when it holds an edit the store has not
 *     seen (wysiwygEditPending); an idle tick serializes nothing
 *
 * @coordinates-with saveToPath.ts — shared save logic with line ending handling
 * @coordinates-with reentryGuard.ts — prevents concurrent save operations
 * @coordinates-with settingsStore.ts — reads autoSaveEnabled and autoSaveInterval
 * @coordinates-with wysiwygFlush.ts — flushActiveWysiwygNow ensures content is synced before save
 * @coordinates-with wysiwygEditPending.ts — whether there is an edit to flush
 * @module hooks/useAutoSave
 */

import { useEffect, useRef } from "react";
import { useWindowLabel } from "@/contexts/WindowContext";
import { useDocumentStore } from "@/stores/documentStore";
import { useTabStore } from "@/stores/tabStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { saveToPath } from "@/services/persistence/saveToPath";
import { isOperationInProgress, saveGuardOperation } from "@/utils/reentryGuard";
import { flushActiveWysiwygNow } from "@/utils/wysiwygFlush";
import { hasPendingWysiwygEdit } from "@/utils/wysiwygEditPending";
import { autoSaveLog, saveError } from "@/utils/debug";

const MIN_INTERVAL_MS = 1000;

/** Hook that periodically saves all dirty documents in the current window at a configurable interval. */
export function useAutoSave() {
  const windowLabel = useWindowLabel();
  const autoSaveEnabled = useSettingsStore((s) => s.general.autoSaveEnabled);
  const autoSaveInterval = useSettingsStore((s) => s.general.autoSaveInterval);
  const lastSaveRef = useRef<number>(0);
  const isSavingRef = useRef(false);

  useEffect(() => {
    if (!autoSaveEnabled) return;

    // Clamp interval to a safe minimum
    const intervalMs = Math.max(
      Number.isFinite(autoSaveInterval) ? autoSaveInterval * 1000 : MIN_INTERVAL_MS,
      MIN_INTERVAL_MS
    );

    const checkAndSave = async () => {
      // Reentry guard: prevent overlapping save cycles on slow filesystems
      if (isSavingRef.current) return;

      // Skip if manual save is in progress (prevents race condition)
      if (isOperationInProgress(windowLabel, "save")) {
        autoSaveLog("Skipping - manual save in progress");
        return;
      }

      // Debounce: Prevent saves within 5 seconds of each other.
      const DEBOUNCE_MS = 5000;
      if (Date.now() - lastSaveRef.current < DEBOUNCE_MS) return;

      isSavingRef.current = true;
      try {
        // An edit the editor has not written to the store yet must get there
        // before isDirty is read. With no such edit the flush would only
        // re-serialize the whole document, so an idle tick skips it.
        const activeTabId = useTabStore.getState().activeTabId?.[windowLabel];
        const activeSaving =
          activeTabId != null &&
          isOperationInProgress(windowLabel, saveGuardOperation(activeTabId));
        if (!activeSaving && hasPendingWysiwygEdit()) flushActiveWysiwygNow();

        // Iterate ALL tabs for this window — not just the active one
        const tabs = useTabStore.getState().tabs[windowLabel] ?? [];
        let anySaved = false;

        for (const tab of tabs) {
          // Move To (or a manual Save / Save As) can take the window-wide save
          // guard while the previous tab's save is awaited — stop rather than
          // save to a path the move is leaving.
          if (isOperationInProgress(windowLabel, "save")) {
            autoSaveLog("Skipping - manual save in progress");
            break;
          }
          // Re-read doc state per tab to get fresh content (avoids stale snapshot)
          const doc = useDocumentStore.getState().getDocument(tab.id);
          // Skip if no document, not dirty, no file path (untitled), file was deleted,
          // or user chose "keep my changes" after external change (divergent)
          if (!doc || !doc.isDirty || !doc.filePath || doc.isMissing || doc.isDivergent) continue;
          if (isOperationInProgress(windowLabel, saveGuardOperation(tab.id))) continue;

          try {
            const success = await saveToPath(tab.id, doc.filePath, doc.content, "auto");
            if (success) {
              anySaved = true;
              autoSaveLog("Saved:", doc.filePath);
            }
          } catch (error) {
            saveError("Auto-save failed for", doc.filePath, error);
          }
        }

        if (anySaved) {
          lastSaveRef.current = Date.now();
        }
      } finally {
        isSavingRef.current = false;
      }
    };

    const interval = setInterval(checkAndSave, intervalMs);

    return () => clearInterval(interval);
  }, [windowLabel, autoSaveEnabled, autoSaveInterval]);
}
