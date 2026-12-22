/**
 * Per-Window Re-Entry Guards
 *
 * Purpose: Prevents concurrent execution of async operations within the same window,
 * while allowing independent operations across different windows.
 *
 * Key decisions:
 *   - Per-window keying (windowLabel:operation) because module-level guards would
 *     block all windows when one shows a dialog (e.g., save confirmation)
 *   - Callers may narrow the operation key to a document (`saveGuardOperation`)
 *     so saving one tab does not lock out another tab in the same window
 *   - withReentryGuard returns undefined (not throws) when locked — callers
 *     can silently skip rather than catching errors
 *   - try/finally ensures locks are always released even on error
 *
 * @coordinates-with plugins/imageHandler/tiptap.ts — guards the clipboard-image paste
 * @coordinates-with plugins/toolbarActions/wysiwygAdapterInsert.ts — guards dialog-backed inserts
 * @coordinates-with plugins/sourceImagePopup/sourceImageActions.ts — guards the browse dialog
 * @module utils/reentryGuard
 */

type GuardKey = string;

const guards = new Map<GuardKey, Set<string>>();

function getGuardKey(windowLabel: string, operation: string): GuardKey {
  return `${windowLabel}:${operation}`;
}

/**
 * Operation key for a single document's save guard. Scoped by tab so saving
 * one document cannot lock out another document in the same window.
 */
export function saveGuardOperation(tabId: string): string {
  return `save:${tabId}`;
}

/**
 * Check if an operation is already in progress for a window.
 */
export function isOperationInProgress(windowLabel: string, operation: string): boolean {
  const key = getGuardKey(windowLabel, operation);
  return guards.has(key);
}

/**
 * Try to acquire a lock for an operation. Returns true if acquired, false if already locked.
 */
function tryAcquireLock(windowLabel: string, operation: string): boolean {
  const key = getGuardKey(windowLabel, operation);
  if (guards.has(key)) {
    return false;
  }
  guards.set(key, new Set());
  return true;
}

/**
 * Release a lock for an operation.
 */
function releaseLock(windowLabel: string, operation: string): void {
  const key = getGuardKey(windowLabel, operation);
  guards.delete(key);
}

/**
 * Execute an async operation with automatic re-entry guard.
 * Returns undefined if the operation is already in progress.
 */
export async function withReentryGuard<T>(
  windowLabel: string,
  operation: string,
  fn: () => Promise<T>
): Promise<T | undefined> {
  if (!tryAcquireLock(windowLabel, operation)) {
    return undefined;
  }
  try {
    return await fn();
  } finally {
    releaseLock(windowLabel, operation);
  }
}
