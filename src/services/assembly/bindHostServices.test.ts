// @vitest-environment node
// The app's binding of the plugins' action seams: each seam member must reach
// the app service it stands for, with its arguments intact.
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  resolveMediaSrc: vi.fn(async (src: string) => `asset://${src}`),
  saveImageToAssets: vi.fn(async () => "./assets/images/a.png"),
  copyImageToAssets: vi.fn(async () => "./assets/images/b.png"),
  saveMediaToAssets: vi.fn(async () => "./assets/media/c.mp4"),
  copyMediaToAssets: vi.fn(async () => "./assets/media/d.mp3"),
  readClipboardImagePath: vi.fn(async () => null),
  readClipboardUrl: vi.fn(async () => "https://example.com"),
  openLinkTarget: vi.fn(async () => {}),
  openExternalLink: vi.fn(async () => true),
  openFilepathLink: vi.fn(async () => true),
  emitOpenFileInCurrentWindow: vi.fn(async () => {}),
  openLocalFileInTab: vi.fn(async () => ({ ok: true })),
  runEditorAction: vi.fn(),
  captureOrigin: vi.fn((windowLabel: string, sourceMode: boolean) => ({
    windowLabel,
    tabId: "tab-1",
    sourceMode,
  })),
  dispatchAdapterToSource: vi.fn(() => true),
  dispatchAdapterToWysiwyg: vi.fn(() => true),
  dispatchWithRetry: vi.fn((_l: string, _o: unknown, _w: unknown, run: () => boolean) => run()),
  getEditorActionOwner: vi.fn(() => ({ owner: true })),
  performUnifiedUndo: vi.fn(() => true),
  performUnifiedRedo: vi.fn(() => false),
  toggleSourceModeWithCheckpoint: vi.fn(),
  getCurrentWindowLabel: vi.fn(() => "doc-7"),
  isShellLanguage: vi.fn((lang: string | null | undefined) => lang === "bash"),
  runInTerminal: vi.fn(async () => ({ ok: true })),
  captureAiEdit: vi.fn(async () => ({ receipt: 1 })),
}));

vi.mock("@/services/media/resolveMediaSrc", () => ({ resolveMediaSrc: m.resolveMediaSrc }));
vi.mock("@/services/media/imageOperations", () => ({
  saveImageToAssets: m.saveImageToAssets,
  copyImageToAssets: m.copyImageToAssets,
}));
vi.mock("@/services/media/mediaOperations", () => ({
  saveMediaToAssets: m.saveMediaToAssets,
  copyMediaToAssets: m.copyMediaToAssets,
}));
vi.mock("@/services/media/clipboardImagePath", () => ({
  readClipboardImagePath: m.readClipboardImagePath,
}));
vi.mock("@/services/editor/clipboardUrl", () => ({ readClipboardUrl: m.readClipboardUrl }));
vi.mock("@/services/navigation/linkOpen", () => ({
  openLinkTarget: m.openLinkTarget,
  openExternalLink: m.openExternalLink,
  openFilepathLink: m.openFilepathLink,
}));
vi.mock("@/services/navigation/openFileEvent", () => ({
  emitOpenFileInCurrentWindow: m.emitOpenFileInCurrentWindow,
}));
vi.mock("@/services/navigation/openWorkflowTarget", () => ({
  openLocalFileInTab: m.openLocalFileInTab,
}));
vi.mock("@/services/editor/runEditorAction", () => ({ runEditorAction: m.runEditorAction }));
vi.mock("@/services/editor/editorActionDispatch", () => ({
  captureOrigin: m.captureOrigin,
  dispatchAdapterToSource: m.dispatchAdapterToSource,
  dispatchAdapterToWysiwyg: m.dispatchAdapterToWysiwyg,
  dispatchWithRetry: m.dispatchWithRetry,
}));
vi.mock("@/services/editor/editorActionOwner", () => ({
  getEditorActionOwner: m.getEditorActionOwner,
}));
vi.mock("@/services/history/unifiedUndoRedo", () => ({
  performUnifiedUndo: m.performUnifiedUndo,
  performUnifiedRedo: m.performUnifiedRedo,
}));
vi.mock("@/services/history/unifiedHistory", () => ({
  toggleSourceModeWithCheckpoint: m.toggleSourceModeWithCheckpoint,
}));
vi.mock("@/services/persistence/workspaceStorage", () => ({
  getCurrentWindowLabel: m.getCurrentWindowLabel,
}));
vi.mock("@/services/terminal/runInTerminal", () => ({
  isShellLanguage: m.isShellLanguage,
  runInTerminal: m.runInTerminal,
}));
vi.mock("@/services/coherence/captureFunnel", () => ({ captureAiEdit: m.captureAiEdit }));

import { bindPluginHostServices } from "./bindHostServices";
import { hostMedia, resetHostMedia } from "@/plugins/shared/hostMedia";
import { hostClipboard, resetHostClipboard } from "@/plugins/shared/hostClipboard";
import { hostLinks, resetHostLinks } from "@/plugins/shared/hostLinks";
import { hostEditorActions, resetHostEditorActions } from "@/plugins/shared/hostEditorActions";
import { hostTerminal, resetHostTerminal } from "@/plugins/shared/hostTerminal";
import { hostCoherence, resetHostCoherence } from "@/plugins/shared/hostCoherence";

afterEach(() => {
  resetHostMedia();
  resetHostClipboard();
  resetHostLinks();
  resetHostEditorActions();
  resetHostTerminal();
  resetHostCoherence();
  vi.clearAllMocks();
});

describe("bindPluginHostServices", () => {
  it("routes media resolution and every asset write to the media services", async () => {
    bindPluginHostServices();
    const bytes = new Uint8Array([1]);

    await expect(hostMedia.resolveSrc("./图/a.png", "[BlockImageView]", "tab-2")).resolves.toBe(
      "asset://./图/a.png",
    );
    await hostMedia.saveImageToAssets(bytes, "a.png", "/文档/x.md");
    await hostMedia.copyImageToAssets("/p/b.png", "/文档/x.md");
    await hostMedia.saveMediaToAssets(bytes, "c.mp4", "/文档/x.md");
    await hostMedia.copyMediaToAssets("/p/d.mp3", "/文档/x.md");

    expect(m.resolveMediaSrc).toHaveBeenCalledWith("./图/a.png", "[BlockImageView]", "tab-2");
    expect(m.saveImageToAssets).toHaveBeenCalledWith(bytes, "a.png", "/文档/x.md");
    expect(m.copyImageToAssets).toHaveBeenCalledWith("/p/b.png", "/文档/x.md");
    expect(m.saveMediaToAssets).toHaveBeenCalledWith(bytes, "c.mp4", "/文档/x.md");
    expect(m.copyMediaToAssets).toHaveBeenCalledWith("/p/d.mp3", "/文档/x.md");
  });

  it("routes both clipboard reads", async () => {
    bindPluginHostServices();

    await expect(hostClipboard.readUrl()).resolves.toBe("https://example.com");
    await expect(hostClipboard.readImagePath()).resolves.toBeNull();
    expect(m.readClipboardImagePath).toHaveBeenCalledTimes(1);
  });

  it("routes every link opener, with `open` passing no fragment navigator", async () => {
    bindPluginHostServices();
    const navigate = () => true;

    hostLinks.open("./笔记.md", "/w/a.md");
    await hostLinks.openTarget("#h", "/w/a.md", navigate);
    await hostLinks.openFileInCurrentWindow("/w/b.md");
    await expect(hostLinks.openExternal("https://x.dev")).resolves.toBe(true);
    await expect(hostLinks.openFilepath("./c.md", null)).resolves.toBe(true);
    await expect(hostLinks.openFileInTab("doc-1", "/w/d.yml")).resolves.toEqual({ ok: true });

    expect(m.openLinkTarget.mock.calls).toEqual([
      ["./笔记.md", "/w/a.md", null],
      ["#h", "/w/a.md", navigate],
    ]);
    expect(m.emitOpenFileInCurrentWindow).toHaveBeenCalledWith("/w/b.md");
    expect(m.openExternalLink).toHaveBeenCalledWith("https://x.dev");
    expect(m.openFilepathLink).toHaveBeenCalledWith("./c.md", null);
    expect(m.openLocalFileInTab).toHaveBeenCalledWith("doc-1", "/w/d.yml");
  });

  it("runs actions, undo/redo and the mode toggle in the CURRENT window", () => {
    bindPluginHostServices();

    hostEditorActions.run("setHeading", { level: 2 });
    expect(hostEditorActions.undo()).toBe(true);
    expect(hostEditorActions.redo()).toBe(false);
    hostEditorActions.toggleSourceMode();

    expect(m.runEditorAction).toHaveBeenCalledWith("setHeading", {
      windowLabel: "doc-7",
      params: { level: 2 },
    });
    expect(m.performUnifiedUndo).toHaveBeenCalledWith("doc-7");
    expect(m.performUnifiedRedo).toHaveBeenCalledWith("doc-7");
    expect(m.toggleSourceModeWithCheckpoint).toHaveBeenCalledWith("doc-7");
  });

  it.each([
    ["source", "dispatchAdapterToSource", true],
    ["wysiwyg", "dispatchAdapterToWysiwyg", false],
  ] as const)(
    "dispatches a %s action through origin capture, the window's owner and the retry",
    (surface, adapter, sourceMode) => {
      bindPluginHostServices();

      hostEditorActions.dispatch("heading:2", surface);

      const origin = { windowLabel: "doc-7", tabId: "tab-1", sourceMode };
      expect(m.captureOrigin).toHaveBeenCalledWith("doc-7", sourceMode);
      expect(m.getEditorActionOwner).toHaveBeenCalledWith("doc-7");
      expect(m.dispatchWithRetry).toHaveBeenCalledWith(
        `heading:2 (${surface})`,
        origin,
        { owner: true },
        expect.any(Function),
      );
      expect(m[adapter]).toHaveBeenCalledWith("heading:2", origin, { owner: true });
    },
  );

  it("routes the terminal and the ledger", async () => {
    bindPluginHostServices();
    const report = { tabId: "t", intentKind: "ai-suggestion", summary: "接受", bufferWasDirty: false };

    expect(hostTerminal.runsLanguage("bash")).toBe(true);
    expect(hostTerminal.runsLanguage("python")).toBe(false);
    await expect(hostTerminal.run("ls", "bash")).resolves.toEqual({ ok: true });
    await expect(hostCoherence.captureAiEdit(report)).resolves.toBeUndefined();

    expect(m.runInTerminal).toHaveBeenCalledWith("ls", "bash");
    expect(m.captureAiEdit).toHaveBeenCalledWith(report);
  });
});
