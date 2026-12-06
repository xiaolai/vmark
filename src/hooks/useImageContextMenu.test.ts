/**
 * Tests for useImageContextMenu hook
 *
 * Tests the image context menu action handling: change, delete, copyPath, revealInFinder.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

// --- Mocks (must be before imports) ---

const mockOpen = vi.fn();
const mockMessage = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => mockOpen(...args),
  message: (...args: unknown[]) => mockMessage(...args),
}));

const mockRevealItemInDir = vi.fn();
vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: (...args: unknown[]) => mockRevealItemInDir(...args),
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn((p: string) => Promise.resolve(p.split("/").slice(0, -1).join("/") || "/")),
  join: vi.fn((...parts: string[]) => Promise.resolve(parts.join("/"))),
}));

const mockToastSuccess = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (...args: unknown[]) => mockToastSuccess(...args) },
}));

const mockCopyImageToAssets = vi.fn();
vi.mock("@/services/media/imageOperations", () => ({
  copyImageToAssets: (...args: unknown[]) => mockCopyImageToAssets(...args),
}));

vi.mock("@/utils/debug", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/debug")>()),
  imageContextMenuWarn: vi.fn(),
  imageContextMenuError: vi.fn(),
}));

import { useImageContextMenu } from "./useImageContextMenu";
import { useImageContextMenuStore } from "@/stores/imageContextMenuStore";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { WindowContext } from "@/contexts/WindowContext";

// --- Helpers ---

const WINDOW = "main";

/**
 * Make a document with `filePath` (null = never saved) the active one in
 * WINDOW, through the real tab and document stores the hook reads.
 */
function openActiveDocument(filePath: string | null): void {
  useTabStore.getState().removeWindow(WINDOW);
  for (const id of Object.keys(useDocumentStore.getState().documents)) {
    useDocumentStore.getState().removeDocument(id);
  }
  const tabId = useTabStore.getState().createTab(WINDOW, filePath);
  useDocumentStore.getState().initDocument(tabId, "", filePath);
}

function inWindow({ children }: { children: ReactNode }) {
  return createElement(
    WindowContext.Provider,
    { value: { windowLabel: WINDOW, isDocumentWindow: true } },
    children,
  );
}

function renderMenu(getView: Parameters<typeof useImageContextMenu>[0]) {
  return renderHook(() => useImageContextMenu(getView), { wrapper: inWindow });
}

interface FakeNode {
  type: { name: string };
  attrs: Record<string, unknown>;
  nodeSize: number;
}

function makeEditorView(overrides: Record<string, unknown> = {}) {
  const imageNode: FakeNode = {
    type: { name: "image" },
    attrs: { src: "old.png", alt: "" },
    nodeSize: 1,
  };
  return {
    state: {
      doc: {
        nodeAt: vi.fn<(pos: number) => FakeNode | null>(() => imageNode),
      },
      tr: {
        setNodeMarkup: vi.fn().mockReturnThis(),
        delete: vi.fn().mockReturnThis(),
      },
    },
    dispatch: vi.fn(),
    // ProseMirror hands back the NodeView's DOM for the position.
    nodeDOM: vi.fn<() => Node | null>(() => null),
    ...overrides,
  };
}

/** A rendered image element, as nodeDOM returns for inline/block images. */
function renderedImage(src: string, alt = "photo"): HTMLImageElement {
  const img = document.createElement("img");
  if (src) img.src = src;
  img.alt = alt;
  return img;
}

describe("useImageContextMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openActiveDocument("/docs/test.md");
    useImageContextMenuStore.setState({
      isOpen: true,
      position: { x: 100, y: 100 },
      imageSrc: "assets/photo.png",
      imageNodePos: 5,
    });
    useImageViewerStore.setState(useImageViewerStore.getInitialState(), true);
    // Mock clipboard
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn(() => Promise.resolve()),
      },
    });
  });

  it("returns a handleAction function", () => {
    const view = makeEditorView();
    const getView = () => view as never;
    const { result } = renderMenu(getView);
    expect(typeof result.current).toBe("function");
  });

  it("does nothing when no editor view is available", async () => {
    const getView = () => null;
    const { result } = renderMenu(getView);

    await act(async () => {
      await result.current("delete");
    });

    // No dispatch should happen
    expect(mockOpen).not.toHaveBeenCalled();
  });

  // --- Delete action ---

  describe("delete action", () => {
    it("deletes the image node at the stored position", async () => {
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("delete");
      });

      expect(view.state.doc.nodeAt).toHaveBeenCalledWith(5);
      expect(view.state.tr.delete).toHaveBeenCalledWith(5, 6); // pos + nodeSize(1)
      expect(view.dispatch).toHaveBeenCalled();
    });

    it("does nothing if no image node at position", async () => {
      const view = makeEditorView();
      view.state.doc.nodeAt.mockImplementation(() => null);
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("delete");
      });

      expect(view.dispatch).not.toHaveBeenCalled();
    });

    it("does nothing if node at position is not an image", async () => {
      const view = makeEditorView();
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "paragraph" },
        attrs: {},
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("delete");
      });

      expect(view.dispatch).not.toHaveBeenCalled();
    });
  });

  // --- View Image action ---

  describe("viewImage action", () => {
    it("opens the viewer with the rendered src, alt and trigger", async () => {
      const img = renderedImage("https://example.com/pic.png", "A photo");
      const view = makeEditorView({ nodeDOM: vi.fn(() => img) });
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      const state = useImageViewerStore.getState();
      expect(state.isOpen).toBe(true);
      expect(state.src).toBe("https://example.com/pic.png");
      expect(state.alt).toBe("A photo");
      expect(state.trigger).toBe(img);
      // Viewing is read-only: the document is untouched.
      expect(view.dispatch).not.toHaveBeenCalled();
    });

    it("falls back to the node's alt text when the image has none", async () => {
      const img = renderedImage("https://example.com/pic.png", "");
      const view = makeEditorView({
        nodeDOM: vi.fn(() => img),
      });
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "image" },
        attrs: { src: "pic.png", alt: "Node alt" },
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      expect(useImageViewerStore.getState().alt).toBe("Node alt");
    });

    it("finds the img inside a block image's figure", async () => {
      const figure = document.createElement("figure");
      const img = renderedImage("https://example.com/block.png", "Block");
      figure.appendChild(img);
      const view = makeEditorView({
        nodeDOM: vi.fn(() => figure),
      });
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "block_image" },
        attrs: { src: "block.png", alt: "Block" },
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      expect(useImageViewerStore.getState().src).toBe("https://example.com/block.png");
      expect(useImageViewerStore.getState().trigger).toBe(img);
    });

    it("stays inert when no rendered image is available", async () => {
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      expect(useImageViewerStore.getState().isOpen).toBe(false);
    });

    it("stays inert when the rendered image has no source", async () => {
      const img = renderedImage("", "");
      const view = makeEditorView({ nodeDOM: vi.fn(() => img) });
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      expect(useImageViewerStore.getState().isOpen).toBe(false);
    });

    it("does nothing when the node at the position is not an image", async () => {
      const view = makeEditorView({ nodeDOM: vi.fn(() => renderedImage("https://example.com/pic.png")) });
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "paragraph" },
        attrs: {},
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("viewImage");
      });

      expect(useImageViewerStore.getState().isOpen).toBe(false);
    });
  });

  // --- Change action ---

  describe("change action", () => {
    it("opens a file dialog and updates the image src", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      mockCopyImageToAssets.mockResolvedValue("assets/image.png");

      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(mockOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: expect.arrayContaining([
            expect.objectContaining({ name: "Images" }),
          ]),
        })
      );
      expect(mockCopyImageToAssets).toHaveBeenCalledWith("/new/image.png", "/docs/test.md");
      expect(view.state.tr.setNodeMarkup).toHaveBeenCalled();
      expect(view.dispatch).toHaveBeenCalled();
    });

    it("does nothing when dialog is cancelled", async () => {
      mockOpen.mockResolvedValue(null);
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(mockCopyImageToAssets).not.toHaveBeenCalled();
      expect(view.dispatch).not.toHaveBeenCalled();
    });

    it("shows warning when document is unsaved", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      openActiveDocument(null);

      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Please save the document first to change images.",
        expect.objectContaining({ kind: "warning" })
      );
    });

    it("shows error on failure", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      mockCopyImageToAssets.mockRejectedValue(new Error("copy failed"));

      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await act(async () => {
        await result.current("change");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Failed to change image.",
        expect.objectContaining({ kind: "error" })
      );
      errorSpy.mockRestore();
    });
  });

  // --- CopyPath action ---

  describe("copyPath action", () => {
    it("copies absolute path to clipboard for relative src", async () => {
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("copyPath");
      });

      expect(navigator.clipboard.writeText).toHaveBeenCalled();
      expect(mockToastSuccess).toHaveBeenCalledWith("Image path copied to clipboard");
    });

    it("shows warning when document is unsaved", async () => {
      openActiveDocument(null);
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("copyPath");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Document must be saved to copy image path.",
        expect.objectContaining({ kind: "warning" })
      );
    });

    it("copies absolute URL as-is", async () => {
      useImageContextMenuStore.setState({ imageSrc: "https://example.com/img.png" });
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("copyPath");
      });

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("https://example.com/img.png");
    });

    it("copies absolute local path as-is", async () => {
      useImageContextMenuStore.setState({ imageSrc: "/absolute/path/img.png" });
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("copyPath");
      });

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("/absolute/path/img.png");
    });

    it("shows error when clipboard write fails", async () => {
      (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("clipboard denied")
      );

      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await act(async () => {
        await result.current("copyPath");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Failed to copy image path.",
        expect.objectContaining({ kind: "error" })
      );
      errorSpy.mockRestore();
    });
  });

  // --- RevealInFinder action ---

  describe("revealInFinder action", () => {
    it("reveals image in Finder", async () => {
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("revealInFinder");
      });

      expect(mockRevealItemInDir).toHaveBeenCalled();
    });

    it("shows warning when document is unsaved", async () => {
      openActiveDocument(null);
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("revealInFinder");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Document must be saved to reveal image.",
        expect.objectContaining({ kind: "warning" })
      );
    });

    it("shows error when reveal fails", async () => {
      mockRevealItemInDir.mockRejectedValue(new Error("no such file"));
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await act(async () => {
        await result.current("revealInFinder");
      });

      expect(mockMessage).toHaveBeenCalledWith(
        "Failed to reveal in Finder.",
        expect.objectContaining({ kind: "error" })
      );
      errorSpy.mockRestore();
    });
  });

  // --- resolveImagePath error path ---

  describe("resolveImagePath error", () => {
    it("handles dirname/join error for relative path by returning null", async () => {
      const { dirname } = await import("@tauri-apps/api/path");
      vi.mocked(dirname).mockRejectedValueOnce(new Error("dirname failed"));

      useImageContextMenuStore.setState({ imageSrc: "relative/path.png" });
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await act(async () => {
        await result.current("copyPath");
      });

      // resolveImagePath returns null, so clipboard.writeText NOT called
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  // --- change action: node not found at position ---

  describe("change action — node guard", () => {
    it("does nothing when node at position is not an image", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      mockCopyImageToAssets.mockResolvedValue("assets/new.png");

      const view = makeEditorView();
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "paragraph" },
        attrs: {},
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(view.dispatch).not.toHaveBeenCalled();
    });

    it("does nothing when nodeAt returns null for change action", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      mockCopyImageToAssets.mockResolvedValue("assets/new.png");

      const view = makeEditorView();
      view.state.doc.nodeAt.mockImplementation(() => null);
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(view.dispatch).not.toHaveBeenCalled();
    });
  });

  // --- change action: block_image type ---

  describe("change action — block_image type", () => {
    it("updates block_image node src successfully", async () => {
      mockOpen.mockResolvedValue("/new/image.png");
      mockCopyImageToAssets.mockResolvedValue("assets/new.png");

      const view = makeEditorView();
      view.state.doc.nodeAt.mockImplementation(() => ({
        type: { name: "block_image" },
        attrs: { src: "old.png" },
        nodeSize: 1,
      }));
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("change");
      });

      expect(view.state.tr.setNodeMarkup).toHaveBeenCalled();
      expect(view.dispatch).toHaveBeenCalled();
    });
  });

  // --- change action: re-entry guard (isChangingImage, line 71) ---

  describe("change action — re-entry guard", () => {
    it("does nothing when isChangingImage is true (concurrent call)", async () => {
      // First call hangs waiting for the dialog
      let resolveOpen!: (value: string | null) => void;
      mockOpen.mockImplementationOnce(() => new Promise<string | null>((res) => { resolveOpen = res; }));

      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      // Start first call (do not await — it hangs at open())
      const firstPromise = result.current("change");

      // Start second call immediately — should be a no-op due to re-entry guard
      await act(async () => { await result.current("change"); });

      // Resolve the hanging dialog so first call can finish
      resolveOpen(null);
      await act(async () => { await firstPromise; });

      // open() should have been called exactly once (second call was no-op)
      expect(mockOpen).toHaveBeenCalledTimes(1);
    });
  });

  // --- revealInFinder: absolutePath null branch (line 168) ---

  describe("revealInFinder — absolutePath null", () => {
    it("does nothing when resolveImagePath returns null for revealInFinder", async () => {
      const { dirname } = await import("@tauri-apps/api/path");
      vi.mocked(dirname).mockRejectedValueOnce(new Error("dirname failed"));

      useImageContextMenuStore.setState({ imageSrc: "relative/path.png" });
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await act(async () => {
        await result.current("revealInFinder");
      });

      // absolutePath is null → revealItemInDir should NOT be called
      expect(mockRevealItemInDir).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  // --- relative path with ./ prefix ---

  describe("copyPath with ./ prefix", () => {
    it("strips ./ prefix when resolving relative path", async () => {
      useImageContextMenuStore.setState({ imageSrc: "./assets/photo.png" });
      const view = makeEditorView();
      const getView = () => view as never;
      const { result } = renderMenu(getView);

      await act(async () => {
        await result.current("copyPath");
      });

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("assets/photo.png")
      );
    });
  });
});
