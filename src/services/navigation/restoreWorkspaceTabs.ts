/**
 * restoreWorkspaceTabs — shared workspace tab-restoration loop.
 *
 * Opening a workspace (via the Open Workspace command, Open Recent Workspace,
 * or bootstrap) restores its previously open files into tabs. This helper is
 * the single source of truth for that loop so the three call sites can't drift
 * apart in dedup safeguards, document init, or line-metadata handling.
 *
 * Key decision — dedup guard: skips any path that already has an open tab
 * (e.g. restored by hot exit), so restoration never creates a duplicate tab
 * for an already-loaded file. The command paths previously omitted this guard.
 *
 * Ownership: a restored text tab goes through
 * `applyFileOwnershipAfterOpen` like every other open — fileOpen, Finder,
 * media, replace-tab — so it is claimed for its workspace instance and a copy
 * already writable in another window makes this one read-only. The media
 * branch had it (openMediaFile); the text branch hand-rolled its own
 * read/create/ingest and skipped it, so a workspace reopened in a second
 * window could hold a second WRITABLE copy of a file.
 *
 * Rollback: a tab this loop created whose initialisation then fails (text
 * ingest, or the ownership claim on either branch) is removed with
 * `detachTab`, not `closeTab` — by this loop for text, by
 * `openMediaFileInNewTab` itself for media. It was never the user's tab, so it must not
 * enter the reopen history, and a tab `createTab` deduplicated onto belongs to
 * another opener and is never removed.
 *
 * @module services/navigation/restoreWorkspaceTabs
 */

import { readDocumentText } from "@/services/files/readDocumentText";
import { useTabStore, tabFilePath } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { usePaneStore } from "@/stores/paneStore";
import { loadSplitLayout } from "@/services/persistence/splitLayoutPersistence";
import { findExistingTabForPath } from "@/services/tabs/findExistingTabForPath";
import { isBinaryMediaPath, openMediaFileInNewTab } from "@/services/navigation/openMediaFile";
import { getReplaceableTab } from "@/services/tabs/replaceableTab";
import { applyFileOwnershipAfterOpen } from "@/services/workspaces/fileOwnership";
import { applyOpenReadOnlyDefault } from "./openReadOnlyDefault";
import { workspaceWarn } from "@/utils/debug";
import { collapseMruToActive } from "@/stores/tabMruStore";
import { withActivationOrigin } from "@/stores/tabActivationBus";
import { useClosedTabScopesStore } from "@/stores/tabStoreClosedScopes";

/**
 * Is `tabId` STILL the clean untitled tab it was when we probed for it?
 *
 * The probe happens before the file reads and the close happens after, so the
 * verdict in between is stale by construction: `await readDocumentText` yields, and
 * in that window the user can type into the tab, save it, or close it. Acting
 * on the old verdict would discard their work — the one outcome this cleanup
 * must never produce. So the decision to close is re-derived from live state at
 * the moment of closing, and a tab that has changed in any way is left alone.
 */
function stillReplaceable(windowLabel: string, tabId: string): boolean {
  const tab = (useTabStore.getState().tabs[windowLabel] ?? []).find((t) => t.id === tabId);
  if (!tab || tab.kind !== "document" || tabFilePath(tab) !== null) return false;
  return !(useDocumentStore.getState().documents[tabId]?.isDirty ?? false);
}

/**
 * Remove a tab this loop created and could not finish initialising. Not
 * `closeTab`: that is the user's close and files the tab under "recently
 * closed", offering to reopen a file whose restore just failed.
 */
function rollBackCreatedTab(windowLabel: string, tabId: string): void {
  useTabStore.getState().detachTab(windowLabel, tabId);
}

/**
 * Restore one binary media path as a path-only tab. Returns whether a tab was
 * created. A tab `createTab` deduplicated onto is another opener's and is not
 * counted. A failed open has already rolled back its own tab
 * (`openMediaFileInNewTab` detaches what it created), so this only reports it.
 */
function restoreMediaTab(windowLabel: string, filePath: string): boolean {
  let created = false;
  try {
    openMediaFileInNewTab(windowLabel, filePath, {
      onTabCreated: (_tabId, isExistingTab) => {
        created = !isExistingTab;
      },
    });
    return created;
  } catch (error) {
    workspaceWarn(`Could not restore media tab: ${filePath}`, error);
    return false;
  }
}

/** A restorable path is a non-empty string — everything else is skipped. */
const isRestorablePath = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/**
 * Restore ONE path. Returns whether a tab was created.
 *
 * Split out of the loop so the loop reads as "for each path, restore it" rather
 * than as five interleaved policies (media routing, read failure, stale dedup,
 * create, ingest failure). Each of those has its own reason, and they were
 * hard to see — and one of them, the stale dedup, was a live defect — while
 * they shared one `try` and one nesting level.
 */
async function restoreOnePath(windowLabel: string, filePath: string): Promise<boolean> {
  // Binary media is path-only and must never be decoded as UTF-8. The shared
  // open pipeline refuses it before any read; this function hand-rolls its own
  // read/create/ingest and so has to consult the same guard. A workspace's
  // persisted tabs are document paths, and a media tab IS a document tab with a
  // path, so an image or video in `lastOpenTabs` reached the text read.
  //
  // INSIDE the failure boundary. This ran outside either catch, so
  // a throw from media routing, document init or the ownership claim rejected
  // `restoreOnePath` — and with it the whole loop, abandoning every sibling
  // path after it. One unrestorable file must cost one tab, not the session.
  if (isBinaryMediaPath(filePath)) return restoreMediaTab(windowLabel, filePath);

  let content: string;
  try {
    content = await readDocumentText(filePath);
  } catch (error) {
    // Read failure only. Nothing was created, so there is nothing to roll back.
    // Kept separate from the catch below so a post-create failure cannot be
    // mislabelled as an unreadable file — and the CAUSE travels with it:
    // moved, deleted, permission-denied and undecodable all land here,
    // and the message alone could not tell a user which of them happened.
    workspaceWarn(`Could not restore tab: ${filePath}`, error);
    return false;
  }

  // Re-check dedup AFTER the read. The caller's verdict was taken before an
  // await, and in that window another opener (hot-exit restore, a Finder open,
  // the user) can create a tab for this same path. `createTab` would then dedup
  // and hand back THEIR tab, and the ingest below would overwrite its contents.
  if (findExistingTabForPath(windowLabel, filePath)) return false;

  // …and the two dedup rules are NOT the same rule.
  // `findExistingTabForPath` matches on the DOCUMENT's filePath, while
  // `createTab` matches on the TAB's — so a tab another opener created but has
  // not ingested yet is invisible above and deduplicated here, and `createTab`
  // hands back THEIR tab id. Deciding ownership by the id set is the only
  // reading that covers both: an id that already existed is not ours.
  const before = new Set((useTabStore.getState().tabs[windowLabel] ?? []).map((t) => t.id));
  const tabId = useTabStore.getState().createTab(windowLabel, filePath);
  if (before.has(tabId)) {
    // Deduplicated onto someone else's tab. Ingesting would overwrite whatever
    // they are loading into it, and the rollback below would CLOSE it — a
    // user-facing close, complete with a false "recently closed" entry — for a
    // failure in this loop.
    return false;
  }
  try {
    // The disk-open door canonicalises AND derives line metadata.
    useDocumentStore.getState().ingestExternalContent(tabId, content, "disk-open", { filePath });
    // Claim + cross-window writable check, after the document exists.
    applyFileOwnershipAfterOpen(tabId, filePath);
    applyOpenReadOnlyDefault(tabId, filePath);
    return true;
  } catch (error) {
    // The file read fine — a real failure after the tab exists (ingest or the
    // ownership claim). Roll the tab back rather than leave an orphan with no
    // document, and surface the actual error instead of hiding it as "file
    // moved".
    rollBackCreatedTab(windowLabel, tabId);
    workspaceWarn(`Failed to initialise restored tab: ${filePath}`, error);
    return false;
  }
}

/**
 * Drop a restoration-cleanup close from the reopen history.
 *
 * `closeTab` is the USER's close: it files the tab under "recently closed", so
 * removing the startup blank left a synthetic Untitled entry there — and as the
 * newest entry it SHADOWED the file the user had actually closed last, which is
 * what Reopen Closed Tab then handed back. There is no silent-removal action on
 * the tab store, so the entry is taken straight back out through the store that
 * recorded it; the scope is searched because `resolveScopeKey` is private to
 * that module and depends on rail mode and tab ownership.
 */
function forgetClosedTab(windowLabel: string, tabId: string): void {
  const scopes = useClosedTabScopesStore.getState().scopesByWindow[windowLabel] ?? {};
  for (const [scopeKey, entries] of Object.entries(scopes)) {
    if (entries.some((entry) => entry.tab.id === tabId)) {
      useClosedTabScopesStore.getState().takeClosedTab(windowLabel, scopeKey, tabId);
      return;
    }
  }
}

/**
 * Restore the given file paths as tabs in `windowLabel`. Paths that already
 * have an open tab are skipped (dedup). Unreadable paths (moved/deleted) are
 * skipped with a warning. The list comes from a persisted workspace config, so
 * it is untrusted: wrong-typed entries are skipped, siblings restored.
 * Returns the number of tabs newly created.
 */
export async function restoreWorkspaceTabs(
  windowLabel: string,
  paths: readonly unknown[] | null | undefined,
): Promise<number> {
  if (!Array.isArray(paths) || paths.length === 0) return 0;

  // #1313 — probe for the startup blank tab BEFORE creating anything, because
  // "replaceable" means "the ONLY tab", and the first restored file destroys
  // that property. Closing happens after, and only if something was restored.
  const replaceable = getReplaceableTab(windowLabel);

  let created = 0;
  for (const rawPath of paths) {
    if (!isRestorablePath(rawPath)) {
      workspaceWarn("Skipping non-restorable session tab path:", rawPath);
      continue;
    }
    const filePath = rawPath;
    // Dedup guard: skip files already open in this window (e.g. hot-exit restore).
    if (findExistingTabForPath(windowLabel, filePath)) continue;

    if (await restoreOnePath(windowLabel, filePath)) created += 1;
  }

  // #1313 — the blank Untitled tab the window launched with is orphaned beside
  // the workspace's files: the dedup guard above matches on PATH, and this
  // tab's path is null, so it can never be matched.
  //
  // `getReplaceableTab` is the EXISTING policy for this — the only tab,
  // untitled, and clean — and every file-open path already honours it
  // (`fileOpen`, Finder open, drag-drop, recent files). This loop was the one
  // seam that bypassed it, so applying it here fixes all three workspace call
  // sites at once rather than patching `openWorkspaceByPath` alone.
  //
  // Guarded on `created`: a workspace whose files have all been moved restores
  // nothing, and closing the user's tab to show them an empty window would be
  // a worse outcome than the orphan.
  if (created > 0 && replaceable && stillReplaceable(windowLabel, replaceable.tabId)) {
    useTabStore.getState().closeTab(windowLabel, replaceable.tabId);
    forgetClosedTab(windowLabel, replaceable.tabId);
  }

  // Every `createTab` above ACTIVATES, so without this the session
  // opens with an MRU in reverse-restore order that the user never produced,
  // and the first `Ctrl+Tab` jumps somewhere arbitrary. Hot-exit restore has
  // the same shape and the same fix; this is the second path, which the first
  // pass missed. Declarative rather than a scoped origin because this loop
  // `await`s per path, and a module-level scope would leak across the await.
  if (created > 0) collapseMruToActive(windowLabel);
  return created;
}

/**
 * Restore the persisted two-pane split layout for `rootPath` (#1081),
 * best-effort. Call AFTER restoreWorkspaceTabs so both panes' documents are
 * already open. Both pane paths are persisted, so restore is deterministic: the
 * primary is made active first, then the split opens with the secondary. If
 * either file isn't open (moved/closed since save) or they resolve to the same
 * tab, the split is skipped.
 */
export function restoreSplitLayout(windowLabel: string, rootPath: string): void {
  const layout = loadSplitLayout(rootPath);
  if (!layout) return;
  const primaryTabId = findExistingTabForPath(windowLabel, layout.primaryPath);
  const secondaryTabId = findExistingTabForPath(windowLabel, layout.secondaryPath);
  if (!primaryTabId || !secondaryTabId || primaryTabId === secondaryTabId) return;

  const pane = usePaneStore.getState();
  // Under a `restore` origin. Every activation below is
  // rehydration, and `user` — the default — makes the MRU record a visit the
  // user never made, immediately after `restoreWorkspaceTabs` collapsed the MRU
  // for exactly that reason. A scope is available here, unlike in that loop,
  // because this function is SYNCHRONOUS: `withActivationOrigin` rejects a
  // thenable at the type boundary because an await inside would leak the origin
  // onto whatever activation interleaved.
  withActivationOrigin("restore", () => {
    // openSplit captures the current active tab as the primary pane, so pin the
    // primary before opening rather than relying on restore order.
    useTabStore.getState().setActiveTab(windowLabel, primaryTabId);
    pane.openSplit(windowLabel, secondaryTabId);
    pane.setFraction(windowLabel, layout.fraction);
    // Toggle, not assign: `openSplit` preserves the previous pane state, so a
    // persisted `true` INVERTS an already-true state to false, and a persisted
    // `false` leaves a stale `true` standing. Read the live value and only
    // toggle when it disagrees, so restore lands on the persisted value either
    // way. `getSplit` reads live state — `usePaneStore.getState()` was captured
    // into `pane` before openSplit/setFraction ran, so re-read it.
    if (usePaneStore.getState().getSplit(windowLabel).syncScroll !== Boolean(layout.syncScroll)) {
      pane.toggleSyncScroll(windowLabel);
    }
  });
}
