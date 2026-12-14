import { beforeEach, describe, expect, it } from "vitest";
import { rebootstrapFormats } from "@/lib/formats/registryBootstrap";
import { useDocumentStore } from "@/stores/documentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTabStore } from "@/stores/tabStore";
import { applyOpenReadOnlyDefault, shouldOpenReadOnly } from "./openReadOnlyDefault";

const WINDOW = "main";

function openTab(filePath: string | null): string {
  const tabId = useTabStore.getState().createTab(WINDOW, filePath);
  useDocumentStore.getState().initDocument(tabId, "", filePath);
  return tabId;
}

describe("shouldOpenReadOnly", () => {
  beforeEach(() => {
    rebootstrapFormats();
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", false);
  });

  it("is off by default", () => {
    expect(shouldOpenReadOnly("/docs/note.md")).toBe(false);
  });

  it("applies to Markdown files when the setting is on", () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    expect(shouldOpenReadOnly("/docs/note.md")).toBe(true);
    expect(shouldOpenReadOnly("/docs/note.markdown")).toBe(true);
    expect(shouldOpenReadOnly("/docs/note.mdx")).toBe(true);
  });

  it("leaves untitled documents editable", () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    expect(shouldOpenReadOnly(null)).toBe(false);
  });

  it("leaves non-Markdown formats alone even when the setting is on", () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    // YAML and plain text already own their format-level read-only defaults;
    // this setting must not reach them.
    expect(shouldOpenReadOnly("/docs/config.yaml")).toBe(false);
    expect(shouldOpenReadOnly("/docs/notes.txt")).toBe(false);
  });
});

describe("applyOpenReadOnlyDefault", () => {
  beforeEach(() => {
    rebootstrapFormats();
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", false);
    useTabStore.getState().removeWindow(WINDOW);
    Object.keys(useDocumentStore.getState().documents).forEach((id) =>
      useDocumentStore.getState().removeDocument(id)
    );
  });

  it("marks a newly opened Markdown document read-only", () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);
    const tabId = openTab("/docs/note.md");

    applyOpenReadOnlyDefault(tabId, "/docs/note.md");

    expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(true);
  });

  it("leaves a Markdown document editable when the setting is off", () => {
    const tabId = openTab("/docs/note.md");

    applyOpenReadOnlyDefault(tabId, "/docs/note.md");

    expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(false);
  });

  it("does not clear an existing per-tab read-only override", () => {
    const tabId = openTab("/docs/note.md");
    useDocumentStore.getState().setReadOnly(tabId, true);

    applyOpenReadOnlyDefault(tabId, "/docs/note.md");

    expect(useDocumentStore.getState().isReadOnly(tabId)).toBe(true);
  });

  it("ignores a tab that no longer exists", () => {
    useSettingsStore.getState().updateMarkdownSetting("openReadOnlyByDefault", true);

    expect(() => applyOpenReadOnlyDefault("missing-tab", "/docs/note.md")).not.toThrow();
  });
});
