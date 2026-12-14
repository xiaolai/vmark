/**
 * openReadOnlyDefault — applies the Markdown "open read-only by default"
 * setting when a file lands in a tab.
 *
 * The setting is a VIEW DEFAULT, not a file lock: it sets the same per-tab
 * `readOnly` flag F10 toggles, so the status-bar lock stays in sync and either
 * direction of the override still works. It only ever sets the flag to true,
 * never false — closing a tab is what retires a per-tab override, so re-opening
 * content into a tab must not silently clear a lock the user chose.
 *
 * Only Markdown is targeted. Formats the registry already opens read-only by
 * default (code viewers, data trees) keep their own format-level policy, and
 * untitled documents stay editable.
 *
 * MCP background opens (`workspace.open`) deliberately do NOT call this: an AI
 * write is gated by the same per-document flag, so forcing the default there
 * would turn "open a file for the user" into a READ_ONLY refusal for the agent.
 * Restores (hot exit, cross-window tab move) replay the persisted per-tab flag
 * instead of consulting the setting, so a tab's state survives a restart or a
 * move unchanged.
 *
 * @coordinates-with stores/settingsStore — markdown.openReadOnlyByDefault
 * @coordinates-with stores/documentStore — setReadOnly
 * @module services/navigation/openReadOnlyDefault
 */

import { dispatchEditor } from "@/lib/formats/registry";
import { useDocumentStore } from "@/stores/documentStore";
import { useSettingsStore } from "@/stores/settingsStore";

const MARKDOWN_FORMAT_ID = "markdown";

/**
 * Whether a file at `filePath` should start in Read-Only Mode.
 *
 * Untitled documents (`null`) are never affected. A path that routes to any
 * format other than Markdown is never affected, even when the setting is on.
 */
export function shouldOpenReadOnly(filePath: string | null): boolean {
  if (!filePath) return false;
  if (!useSettingsStore.getState().markdown.openReadOnlyByDefault) return false;
  return dispatchEditor(filePath).id === MARKDOWN_FORMAT_ID;
}

/** Apply the default to a tab whose file has just been read. No-op otherwise. */
export function applyOpenReadOnlyDefault(tabId: string, filePath: string | null): void {
  if (!shouldOpenReadOnly(filePath)) return;
  useDocumentStore.getState().setReadOnly(tabId, true);
}
