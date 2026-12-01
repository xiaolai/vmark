/**
 * Purpose: bind the app's services to the plugins' action seams — the asset
 * store, the clipboard, the link openers, the editor-action executor, the
 * terminal and the provenance ledger.
 *
 * The sibling of `bindHostSettings.ts`, which binds what plugins READ
 * (settings, document identity, chrome). This file binds what plugins ASK THE
 * APP TO DO. Each seam under `plugins/shared/` has a working no-op default and
 * no app import, so a plugin still runs when lifted out of this repo; this is
 * the file that makes it act inside VMark. Called once at startup, from
 * `bindPluginHostSettings()`.
 *
 * Each `bindHostX` call REPLACES that seam's binding, so every member of one
 * seam is bound in exactly one place — `hostLinks` lives wholly here.
 *
 * @coordinates-with services/assembly/bindHostSettings.ts — calls this, binds the read seams
 * @coordinates-with plugins/shared/hostEditorActions.ts — the executor seam
 * @module services/assembly/bindHostServices
 */

import { bindContextMenuItems } from "@/plugins/editorContextMenu/snapshot";
import { enabledInFor } from "@/plugins/toolbarActions/actionApplicability";
import * as peekCodec from "@/services/editor/sourcePeek";
import { bindSourcePeekCodec } from "@/plugins/shared/sourcePeekCodec";
import { bindHostMedia } from "@/plugins/shared/hostMedia";
import { bindHostClipboard } from "@/plugins/shared/hostClipboard";
import { bindHostLinks } from "@/plugins/shared/hostLinks";
import { bindHostEditorActions } from "@/plugins/shared/hostEditorActions";
import { bindHostTerminal } from "@/plugins/shared/hostTerminal";
import { bindHostCoherence } from "@/plugins/shared/hostCoherence";
import { patchHostDocument } from "@/plugins/shared/hostDocument";
import { patchHostEditors } from "@/plugins/shared/hostEditors";
import {
  clearContextMenuSourceView,
  setContextMenuSourceView,
} from "@/services/editor/clipboardBridge";
import { setDocumentLineEnding } from "@/services/formats/lineEndingMetadata";
import type { ActionId } from "@/plugins/actions/types";
import type { AdapterAction } from "@/plugins/toolbarActions/adapterActions";
import { resolveMediaSrc } from "@/services/media/resolveMediaSrc";
import { insertBlockImageNode, copyImageToAssets, saveImageToAssets } from "@/services/media/imageOperations";
import { insertBlockVideoNode, insertBlockAudioNode, copyMediaToAssets, saveMediaToAssets } from "@/services/media/mediaOperations";
import { readClipboardImagePath } from "@/services/media/clipboardImagePath";
import { readClipboardUrl } from "@/services/editor/clipboardUrl";
import {
  openExternalLink,
  openFilepathLink,
  openLinkTarget,
} from "@/services/navigation/linkOpen";
import { emitOpenFileInCurrentWindow } from "@/services/navigation/openFileEvent";
import { openLocalFileInTab } from "@/services/navigation/openWorkflowTarget";
import { runEditorAction } from "@/services/editor/runEditorAction";
import {
  captureOrigin,
  dispatchAdapterToSource,
  dispatchAdapterToWysiwyg,
  dispatchWithRetry,
} from "@/services/editor/editorActionDispatch";
import { getEditorActionOwner } from "@/services/editor/editorActionOwner";
import { performUnifiedRedo, performUnifiedUndo } from "@/services/history/unifiedUndoRedo";
import { toggleSourceModeWithCheckpoint } from "@/services/history/unifiedHistory";
import { getCurrentWindowLabel } from "@/services/persistence/workspaceStorage";
import { isShellLanguage, runInTerminal } from "@/services/terminal/runInTerminal";
import { captureAiEdit } from "@/services/coherence/captureFunnel";

/**
 * Dispatch an adapter action through the executor's guarded mechanics: origin
 * capture (tab + surface), the window's retry owner, IME-safe dispatch and the
 * mount retry. The plugin has already refused an unknown action id.
 */
function dispatchAdapterAction(action: AdapterAction, surface: "wysiwyg" | "source"): void {
  const windowLabel = getCurrentWindowLabel();
  const origin = captureOrigin(windowLabel, surface === "source");
  const owner = getEditorActionOwner(windowLabel);
  const dispatch = () =>
    surface === "source"
      ? dispatchAdapterToSource(action, origin, owner)
      : dispatchAdapterToWysiwyg(action, origin, owner);
  dispatchWithRetry(`${action} (${surface})`, origin, owner, dispatch);
}

/** Point the plugins' action seams at the app's services. */
export function bindPluginHostServices(): void {
  bindSourcePeekCodec(peekCodec);
  bindHostMedia({
    insertBlockImageNode: (...args) => insertBlockImageNode(...args),
    insertBlockVideoNode: (...args) => insertBlockVideoNode(...args),
    insertBlockAudioNode: (...args) => insertBlockAudioNode(...args),
    resolveSrc: (src, logPrefix, ownerTabId) => resolveMediaSrc(src, logPrefix, ownerTabId),
    saveImageToAssets: (...args) => saveImageToAssets(...args),
    copyImageToAssets: (...args) => copyImageToAssets(...args),
    saveMediaToAssets: (...args) => saveMediaToAssets(...args),
    copyMediaToAssets: (...args) => copyMediaToAssets(...args),
  });

  bindHostClipboard({ readUrl: () => readClipboardUrl(), readImagePath: () => readClipboardImagePath() });

  // The opener the editor's own links use: a URL through the
  // scheme-allowlisted OS opener, a file path in a tab. A `#fragment` never
  // reaches `open` — the preview guard leaves it to the page.
  bindHostLinks({
    open: (href, sourcePath) => void openLinkTarget(href, sourcePath, null),
    openTarget: (...args) => openLinkTarget(...args),
    openFileInCurrentWindow: (path) => emitOpenFileInCurrentWindow(path),
    openExternal: (...args) => openExternalLink(...args),
    openFilepath: (...args) => openFilepathLink(...args),
    openFileInTab: (...args) => openLocalFileInTab(...args),
  });

  // Action ids cross the seam as strings; `runEditorAction` refuses one it
  // has no definition for, and the toolbar plugin refuses a non-adapter id
  // before it reaches `dispatch`.
  bindHostEditorActions({
    run: (actionId, params) =>
      runEditorAction(actionId as ActionId, { windowLabel: getCurrentWindowLabel(), params }),
    dispatch: (action, surface) => dispatchAdapterAction(action as AdapterAction, surface),
    undo: () => performUnifiedUndo(getCurrentWindowLabel()),
    redo: () => performUnifiedRedo(getCurrentWindowLabel()),
    toggleSourceMode: () => toggleSourceModeWithCheckpoint(getCurrentWindowLabel()),
  });

  bindHostTerminal({
    runsLanguage: (language) => isShellLanguage(language),
    run: (source, language) => runInTerminal(source, language),
  });

  bindHostCoherence({
    captureAiEdit: async (report) => {
      await captureAiEdit(report);
    },
  });

  patchHostEditors({
    setContextMenuSourceView: (view) => setContextMenuSourceView(view as never),
    clearContextMenuSourceView: (view) => clearContextMenuSourceView(view as never),
  });

  patchHostDocument({
    setActiveLineEnding: (target) => setDocumentLineEnding(target),
  });
}

/** Project the host menu's descriptors onto the toolbar rules used by editor snapshots. */
export function bindPluginContextMenu(descriptors: readonly { run: { type: string; action?: AdapterAction } }[]): void {
  bindContextMenuItems(descriptors.flatMap(({ run }) =>
    run.type === "adapter" && run.action ? [{ action: run.action, enabledIn: enabledInFor(run.action) }] : [],
  ));
}
