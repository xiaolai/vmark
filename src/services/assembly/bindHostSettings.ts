/**
 * Purpose: bind the app's stores to the plugins' host seams — settings,
 * document identity, editor chrome, notices, the link opener, and the
 * diagram renderers the preview popup draws with.
 *
 * Called once at startup. Plugins depend on `plugins/shared/hostSettings`,
 * which has working defaults and no store import, so they still run when
 * lifted out of this repo — this is the file that makes them read the user's
 * real preferences inside VMark.
 *
 * @coordinates-with plugins/shared/hostSettings.ts — the seam
 * @module services/assembly/bindHostSettings
 */

import { bindHostSettings } from "@/plugins/shared/hostSettings";
import { bindHostDocument } from "@/plugins/shared/hostDocument";
import { bindHostShortcuts } from "@/plugins/shared/hostShortcuts";
import { bindHostSearch, type SearchQuery } from "@/plugins/shared/hostSearch";
import {
  bindHostPopups,
  type MediaPopupRequest,
  type ImageMenuRequest,
  type ImageViewerRequest,
  type FootnotePopupRequest,
} from "@/plugins/shared/hostPopups";
import { useSettingsStore, useShortcutsStore } from "@/stores/settingsStore";
import { DEFAULT_CJK_FORMATTING } from "@/lib/cjkFormatter/types";
import { useTabStore } from "@/stores/tabStore";
import { useUIStore } from "@/stores/uiStore";
import { useEditorContextMenuStore } from "@/stores/editorContextMenuStore";
import { useEditorStore } from "@/stores/editorStore";
import { bindHostEditors } from "@/plugins/shared/hostEditors";
import { bindHostViewModes } from "@/plugins/shared/hostViewModes";
import { useImagePasteToastStore } from "@/stores/imagePasteToastStore";
import { bindHostNotify } from "@/plugins/shared/hostNotify";
import { bindHostLinks } from "@/plugins/shared/hostLinks";
import { openLinkTarget } from "@/services/navigation/linkOpen";
import { imeToast } from "@/services/ime/imeToast";
import { useSourcePeekStore } from "@/stores/sourcePeekStore";
import { bindSourcePeekStore } from "@/plugins/sourcePeekInline/peekStore";
import { useWorkflowStore } from "@/stores/workflowStore";
import { bindWorkflowPort } from "@/plugins/codemirror/workflowPort";
import { useBlockMathEditingStore } from "@/stores/blockMathEditingStore";
import { bindBlockMathEditingStore } from "@/plugins/codePreview/editingRegistry";
import { useDocumentStore, useUnifiedHistoryStore } from "@/stores/documentStore";
import { getWindowLabel } from "@/services/navigation/windowFocus";
import { registerDiagramPreviewers } from "./registerDiagramPreviewers";

/** The document behind `windowLabel`'s active tab, or undefined. */
function activeDoc(windowLabel: string) {
  const tabId = useTabStore.getState().activeTabId[windowLabel] ?? null;
  return tabId ? useDocumentStore.getState().getDocument(tabId) : undefined;
}
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useFootnotePopupStore } from "@/stores/footnotePopupStore";
import { useMediaPopupStore } from "@/stores/mediaPopupStore";
import { useImageContextMenuStore } from "@/stores/imageContextMenuStore";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import { useLinkPopupStore } from "@/stores/linkPopupStore";
import { useLinkCreatePopupStore } from "@/stores/linkCreatePopupStore";
import { useWikiLinkPopupStore } from "@/stores/wikiLinkPopupStore";
import { useHeadingPickerStore } from "@/stores/headingPickerStore";

/** Point the plugin seam at the live settings store. */
export function bindPluginHostSettings(): void {
  bindHostSettings({
    tabSize: () => useSettingsStore.getState().general.tabSize ?? 2,
    onChange: (listener) => useSettingsStore.subscribe(listener),
    tableFitToWidth: () => useSettingsStore.getState().markdown.tableFitToWidth ?? false,
    lintEnabled: () => useSettingsStore.getState().markdown.lintEnabled ?? true,
    preserveLineBreaks: () => useSettingsStore.getState().markdown.preserveLineBreaks ?? false,
    hardBreakStyleOnSave: () =>
      useSettingsStore.getState().markdown.hardBreakStyleOnSave ?? "preserve",
    copyImagesToAssets: () => useSettingsStore.getState().image.copyToAssets ?? true,
    preserveBlankLines: () => useSettingsStore.getState().markdown.preserveBlankLines ?? true,
    cjkFormatting: () => useSettingsStore.getState().cjkFormatting ?? DEFAULT_CJK_FORMATTING,
    copyOnSelect: () => useSettingsStore.getState().markdown.copyOnSelect ?? false,
    pasteMode: () => useSettingsStore.getState().markdown.pasteMode ?? "smart",
    htmlRendering: () => {
      const m = useSettingsStore.getState().markdown;
      return {
        mode: m.htmlRenderingMode ?? "sanitized",
        allowlistLevel: m.htmlAllowlistLevel ?? "strict",
        customTags: m.htmlAllowlistCustomTags ?? "",
      };
    },
  });

  bindHostEditors({
    source: () => useEditorStore.getState().source,
    wysiwyg: () => useEditorStore.getState().tiptap,
    activeSourceView: () => useEditorStore.getState().active.activeSourceView,
    reportSourceContext: (context, view) =>
      useEditorStore.getState().setSourceContext(context as never, view as never),
  });

  registerDiagramPreviewers();
  bindWorkflowPort(useWorkflowStore as never);
  bindSourcePeekStore(useSourcePeekStore as never);
  bindBlockMathEditingStore(useBlockMathEditingStore as never);

  bindHostDocument({
    // The seam's default is null ("no window"), which is the honest answer for
    // a lifted-out plugin and the WRONG one inside VMark: unbound, every
    // caller of `activeFilePathForCurrentWindow()` would resolve relative
    // links against nothing. This line is what makes it the app's real window.
    currentWindowLabel: () => getWindowLabel(),
    activeFilePath: (windowLabel) => {
      const tabId = useTabStore.getState().activeTabId[windowLabel] ?? null;
      if (!tabId) return null;
      return useDocumentStore.getState().getDocument(tabId)?.filePath ?? null;
    },
    reportCursorInfo: (windowLabel, info) => {
      const tabId = useTabStore.getState().activeTabId[windowLabel] ?? null;
      if (tabId) useDocumentStore.getState().setCursorInfo(tabId, info);
    },
    isTabDirty: (tabId) => useDocumentStore.getState().getDocument(tabId)?.isDirty ?? false,
    workspaceRoot: () => useWorkspaceStore.getState().rootPath ?? null,
    activeContent: (windowLabel) => activeDoc(windowLabel)?.content ?? "",
    activeHardBreakStyle: (windowLabel) => activeDoc(windowLabel)?.hardBreakStyle ?? "unknown",
    checkpoint: (windowLabel, snapshot) => {
      const tabId = useTabStore.getState().activeTabId[windowLabel] ?? null;
      if (!tabId) return;
      useUnifiedHistoryStore.getState().createCheckpoint(tabId, {
        markdown: snapshot.markdown,
        mode: snapshot.mode,
        cursorInfo: null,
      });
    },
    activeFormatId: (windowLabel) => {
      const tabs = useTabStore.getState();
      const tabId = tabs.activeTabId[windowLabel] ?? null;
      const tab = tabId ? tabs.findTabById(tabId) : null;
      return tab && tab.kind === "document" ? tab.formatId : null;
    },
  });

  // Typed explicitly rather than inferred: this is the boundary where the
  // plugins' request shape meets the app's store, and a silent mismatch here
  // is exactly what the seam exists to prevent.
  bindHostSearch({
    // Typed at the boundary rather than inferred: this is where the app's
    // search slice meets the shape the plugins declare.
    current: (): SearchQuery => useUIStore.getState().search,
    reportMatches: (count, index) => useUIStore.getState().searchSetMatches(count, index),
    findNext: () => useUIStore.getState().searchFindNext(),
    findPrevious: () => useUIStore.getState().searchFindPrevious(),
    open: () => useUIStore.getState().searchOpen(),
    onChange: (listener) => useUIStore.subscribe(listener),
  });

  bindHostViewModes({
    focusMode: () => useUIStore.getState().focusModeEnabled,
    typewriterMode: () => useUIStore.getState().typewriterModeEnabled,
    diagramPreview: () => useUIStore.getState().diagramPreviewEnabled,
    onChange: (listener) => useUIStore.subscribe(listener),
  });

  bindHostShortcuts({
    getShortcut: (id) => useShortcutsStore.getState().getShortcut(id),
    onChange: (listener) => useShortcutsStore.subscribe(listener),
  });

  bindHostNotify({
    success: (message) => imeToast.success(message),
    info: (message) => imeToast.info(message),
    error: (message) => {
      imeToast.error(message);
    },
  });

  // The opener the editor's own links use: a URL through the
  // scheme-allowlisted OS opener, a file path in a tab. A `#fragment` never
  // reaches here — the preview guard leaves it to the page.
  bindHostLinks({
    open: (href, sourcePath) => void openLinkTarget(href, sourcePath, null),
  });

  bindHostPopups({
    openMediaPopup: (request: MediaPopupRequest) =>
      useMediaPopupStore.getState().openPopup(request),
    openImageMenu: (request: ImageMenuRequest) =>
      useImageContextMenuStore.getState().openMenu(request),
    openImageViewer: (request: ImageViewerRequest) =>
      useImageViewerStore.getState().open(request),
    openFootnotePopup: (r: FootnotePopupRequest) =>
      useFootnotePopupStore
        .getState()
        .openPopup(r.label, r.content, r.anchorRect, r.definitionPos, r.referencePos, r.autoFocus),
    openLinkPopup: (r) => useLinkPopupStore.getState().openPopup(r),
    openLinkCreatePopup: (r) => useLinkCreatePopupStore.getState().openPopup(r),
    openWikiLinkPopup: (r) =>
      useWikiLinkPopupStore.getState().openPopup(r.anchorRect, r.target, r.nodePos),
    openHeadingPicker: (r) =>
      useHeadingPickerStore
        .getState()
        .openPicker(r.headings, r.onSelect, {
          anchorRect: r.anchorRect,
          containerBounds: r.containerBounds,
        }),
    anyLinkSurfaceOpen: () =>
      useLinkPopupStore.getState().isOpen ||
      useLinkCreatePopupStore.getState().isOpen ||
      useWikiLinkPopupStore.getState().isOpen ||
      useHeadingPickerStore.getState().isOpen,
    showImagePasteToast: (r) => {
      const toast = useImagePasteToastStore.getState();
      // `onDismiss` is optional at the seam and required by the store: a
      // plugin that does not care what happens on dismiss should not have to
      // say so.
      const onDismiss = r.onDismiss ?? (() => {});
      if (r.imageResults) toast.showMultiToast({ ...r, imageResults: r.imageResults, onDismiss });
      else toast.showToast({ ...r, imagePath: r.imagePath, imageType: r.imageType, onDismiss });
    },
    openEditorContextMenu: (r) =>
      useEditorContextMenuStore.getState().openMenu(r),
    dismissUniversalToolbar: () => {
      const ui = useUIStore.getState();
      if (!ui.universalToolbarVisible) return false;
      ui.setUniversalToolbarVisible(false);
      return true;
    },
  });
}
