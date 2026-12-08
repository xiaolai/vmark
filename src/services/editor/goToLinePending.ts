/**
 * Pending Go to Line target for a tab whose Source editor is not mounted
 * yet. Consumed once, on mount, the same way lint and content-search
 * jumps are. A consumed jump owns the viewport.
 *
 * @coordinates-with components/Editor/sourcePendingNav.ts — consumes this on mount
 * @coordinates-with services/windowClose/tabCleanup.ts — drops it with the tab
 * @module services/editor/goToLinePending
 */

const pending = new Map<string, number>();

/** Remember a 1-based line to select the next time Source mounts for `tabId`. */
export function setPendingGoToLine(tabId: string, line: number): void {
  pending.set(tabId, line);
}

/** Take the pending line, if any. A second call returns nothing. */
export function consumePendingGoToLine(tabId: string): number | undefined {
  const line = pending.get(tabId);
  if (line === undefined) return undefined;
  pending.delete(tabId);
  return line;
}

/** Drop a pending jump without applying it (tab closed, or the switch was refused). */
export function clearPendingGoToLine(tabId: string): void {
  pending.delete(tabId);
}
