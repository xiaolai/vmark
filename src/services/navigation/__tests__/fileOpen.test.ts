// @vitest-environment node
/**
 * Unit tests for openFileInNewTabCore — dedup guard behavior.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fileBytes } from "@/test/fileBytes";

// A document is read as BYTES (services/files/readDocumentText.ts); `fileText`
// is the text the mocked file holds, served through plugin-fs `readFile`.
const { fileText } = vi.hoisted(() => ({
  fileText: vi.fn<(path: string) => Promise<string>>(async () => ""),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readFile: (path: string) => fileBytes(fileText(path)),
}));
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { rebootstrapFormats } from "@/lib/formats/registryBootstrap";
import { openFileInNewTabCore } from "../fileOpen";

const WINDOW = "main";

// Reset stores before each test
function resetStores() {
  useTabStore.setState({
    tabs: {},
    activeTabId: {},
    untitledCounter: 0,
    closedTabs: {},
  });
  // Reset document store — clear all documents
  const docState = useDocumentStore.getState();
  const docIds = Object.keys(docState.documents);
  for (const id of docIds) {
    docState.removeDocument(id);
  }
  useSettingsStore.setState({
    general: { ...useSettingsStore.getState().general, workspaceRailMode: false },
    markdown: { ...useSettingsStore.getState().markdown, openReadOnlyByDefault: false },
  });
}

describe("openFileInNewTabCore", () => {
  beforeEach(() => {
    resetStores();
    vi.clearAllMocks();
    rebootstrapFormats();
  });

  it("creates tab and initializes document for a new file", async () => {
    fileText.mockResolvedValue("# Hello");

    await openFileInNewTabCore(WINDOW, "/Users/test/file.md");

    const tabs = useTabStore.getState().getTabsByWindow(WINDOW);
    expect(tabs).toHaveLength(1);
    const doc = useDocumentStore.getState().getDocument(tabs[0].id);
    expect(doc).toBeDefined();
    expect(doc!.content).toBe("# Hello");
  });

  it("marks a same-file duplicate read-only when rail mode is enabled", async () => {
    useSettingsStore.setState({
      general: { ...useSettingsStore.getState().general, workspaceRailMode: true },
    });
    const existingId = useTabStore.getState().createTab("doc-1", "/Users/test/file.md");
    useDocumentStore.getState().initDocument(existingId, "# Existing", "/Users/test/file.md");
    fileText.mockResolvedValue("# Hello");

    await openFileInNewTabCore(WINDOW, "/Users/test/file.md");

    const openedId = useTabStore.getState().getActiveTab(WINDOW)?.id;
    expect(openedId).toBeTruthy();
    expect(useDocumentStore.getState().getDocument(openedId!)?.readOnly).toBe(true);
  });

  it("does NOT overwrite content when createTab deduplicates", async () => {
    // Pre-create a tab with existing content
    const existingId = useTabStore.getState().createTab(WINDOW, "/Users/test/file.md");
    useDocumentStore.getState().initDocument(existingId, "# Original", "/Users/test/file.md");

    fileText.mockResolvedValue("# Overwritten");

    // Call openFileInNewTabCore for the same path — should detect dedup
    await openFileInNewTabCore(WINDOW, "/Users/test/file.md");

    // Content must NOT be overwritten
    const doc = useDocumentStore.getState().getDocument(existingId);
    expect(doc!.content).toBe("# Original");
    // The file should not even be read when dedup is detected
    expect(fileText).not.toHaveBeenCalled();
  });

  it("does NOT detach existing tab on dedup", async () => {
    // Pre-create a tab
    useTabStore.getState().createTab(WINDOW, "/Users/test/file.md");

    fileText.mockRejectedValue(new Error("read failed"));

    await openFileInNewTabCore(WINDOW, "/Users/test/file.md");

    // Tab should still exist (not detached)
    const tabs = useTabStore.getState().getTabsByWindow(WINDOW);
    expect(tabs).toHaveLength(1);
  });

  describe("Markdown read-only default", () => {
    const setDefault = (on: boolean) =>
      useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", on);

    it("opens a Markdown file read-only when the setting is on", async () => {
      setDefault(true);
      fileText.mockResolvedValue("# Hello");

      await openFileInNewTabCore(WINDOW, "/Users/test/read-only.md");

      const tabId = useTabStore.getState().getTabsByWindow(WINDOW).at(-1)!.id;
      expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(true);
    });

    it("keeps a Markdown file editable when the setting is off", async () => {
      fileText.mockResolvedValue("# Hello");

      await openFileInNewTabCore(WINDOW, "/Users/test/editable.md");

      const tabId = useTabStore.getState().getTabsByWindow(WINDOW).at(-1)!.id;
      expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(false);
    });

    it("leaves non-Markdown files editable even when the setting is on", async () => {
      setDefault(true);
      fileText.mockResolvedValue("plain text");

      await openFileInNewTabCore(WINDOW, "/Users/test/notes.txt");

      const tabId = useTabStore.getState().getTabsByWindow(WINDOW).at(-1)!.id;
      expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(false);
    });

    it("does not clear a per-tab F10 override when the file is re-opened (dedup)", async () => {
      setDefault(true);
      fileText.mockResolvedValue("# Hello");
      await openFileInNewTabCore(WINDOW, "/Users/test/override.md");
      const tabId = useTabStore.getState().getTabsByWindow(WINDOW).at(-1)!.id;
      // The user enabled editing for THIS tab (F10), then re-opened the same file.
      useDocumentStore.getState().setReadOnly(tabId, false);

      await openFileInNewTabCore(WINDOW, "/Users/test/override.md");

      expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(false);
    });
  });
});
