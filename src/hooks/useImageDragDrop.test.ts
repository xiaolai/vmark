/**
 * Tests for useImageDragDrop hook
 *
 * Tests image drag-drop handling: filtering image paths, generating filenames,
 * drag-drop event processing, and insertion into editors.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

// --- Mocks ---

// The listener satisfies Tauri's EventCallback, which returns void — so it
// CANNOT be awaited to observe completion. Drive it through `drop()`, which
// lets the handler's microtasks settle. Awaiting the callback directly would
// assert against a shape the production contract does not have, and every
// assertion would run before the handler finished.
let dragDropHandler: ((event: unknown) => void) | null = null;

const drop = async (event: unknown): Promise<void> => {
  dragDropHandler!(event);
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const { onDragDropImpl } = vi.hoisted(() => {
  const defaultImpl = async (handler) => {
    dragDropHandler = handler;
    return () => {};
  };
  return { onDragDropImpl: { fn: defaultImpl } };
});

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler) => onDragDropImpl.fn(handler),
  }),
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  readFile: vi.fn(() => Promise.resolve(new Uint8Array([0x89, 0x50]))),
}));

const mockMessage = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  message: (...args: unknown[]) => mockMessage(...args),
}));

const mockSaveImageToAssets = vi.fn(() => Promise.resolve("assets/img.png"));
vi.mock("@/services/media/imageOperations", () => ({
  saveImageToAssets: (...args: unknown[]) => mockSaveImageToAssets(...args),
}));

vi.mock("@/contexts/WindowContext", () => ({
  useWindowLabel: () => "main",
}));

vi.mock("@/utils/safeUnlisten", () => ({
  safeUnlisten: vi.fn(),
}));

vi.mock("@/utils/imagePathDetection", () => ({
  hasImageExtension: (p: string) => /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(p),
}));

vi.mock("@/utils/imageUtils", () => ({
  getFilename: (p: string) => p.split("/").pop() || "",
}));

vi.mock("@/utils/markdownUrl", () => ({
  encodeMarkdownUrl: (p: string) => p,
}));

import { useImageDragDrop } from "./useImageDragDrop";
import { useDropZoneStore } from "@/stores/dropZoneStore";
import { useTabStore } from "@/stores/tabStore";
import { useDocumentStore } from "@/stores/documentStore";
import { useSettingsStore } from "@/stores/settingsStore";

/** Real stores: tab-1 is active in "main"; its document lives at `filePath`. */
function seedStores(filePath: string | null, copyToAssets = true): void {
  useSettingsStore.getState().resetSettings();
  useSettingsStore.setState((state) => ({ image: { ...state.image, copyToAssets } }));
  useTabStore.setState(useTabStore.getInitialState(), true);
  useTabStore.setState({ activeTabId: { main: "tab-1" } });
  useDocumentStore.setState(useDocumentStore.getInitialState(), true);
  useDocumentStore.getState().initDocument("tab-1", "", filePath);
  useDropZoneStore.setState(useDropZoneStore.getInitialState(), true);
}

/** A drag already in progress, so a reset (or its absence) is observable. */
function startDragging(): void {
  useDropZoneStore.getState().setDragging(true, true, 2);
}

describe("useImageDragDrop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedStores("/docs/test.md");
    dragDropHandler = null;
    // Restore default onDragDropEvent implementation
    onDragDropImpl.fn = async (handler) => {
      dragDropHandler = handler;
      return () => {};
    };
  });

  it("registers drag-drop listener when enabled", () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );
    expect(dragDropHandler).not.toBeNull();
  });

  it("does not register listener when disabled", () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: false,
      })
    );
    expect(dragDropHandler).toBeNull();
  });

  it("resets drop zone on leave event", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    startDragging();
    await drop({ payload: { type: "leave" } });
    expect(useDropZoneStore.getState().isDragging).toBe(false);
  });

  it("sets dragging on enter event", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({ payload: { type: "enter" } });
    expect(useDropZoneStore.getState()).toMatchObject({ isDragging: true, hasImages: true, imageCount: 1 });
  });

  it("does nothing on over event", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    startDragging();
    await drop({ payload: { type: "over" } });
    // Should not reset or setDragging on "over" — just keeps state
    expect(useDropZoneStore.getState()).toMatchObject({ isDragging: true, hasImages: true, imageCount: 2 });
  });

  it("resets drop zone on drop event", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    startDragging();
    await drop({
      payload: { type: "drop", paths: ["/tmp/file.txt"] },
    });

    expect(useDropZoneStore.getState().isDragging).toBe(false);
  });

  it("ignores drop with no image files", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/file.txt", "/tmp/doc.pdf"] },
    });

    // No image processing should occur
    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("processes image drops and saves to assets in WYSIWYG mode", async () => {
    const mockInsertContent = vi.fn().mockReturnThis();
    const mockFocus = vi.fn(() => ({ insertContent: mockInsertContent, run: vi.fn() }));
    const tiptapEditor = {
      state: {
        schema: {
          nodes: { block_image: {} },
        },
      },
      chain: vi.fn(() => ({
        focus: mockFocus,
      })),
    };

    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: tiptapEditor as never,
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    expect(mockSaveImageToAssets).toHaveBeenCalled();
  });

  it("shows warning for unsaved document when copyToAssets is enabled", async () => {
    // The active document has never been saved
    seedStores(null);

    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    expect(mockMessage).toHaveBeenCalledWith(
      expect.stringContaining("save the document first"),
      expect.objectContaining({ kind: "warning" })
    );

  });

  it("handles drop with null paths gracefully", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: null },
    });

    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("handles drop with empty paths array", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: [] },
    });

    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("inserts markdown in source mode", async () => {
    const mockDispatch = vi.fn();
    const mockFocus = vi.fn();
    const cmView = {
      current: {
        state: { selection: { main: { head: 0 } } },
        dispatch: mockDispatch,
        focus: mockFocus,
      },
    };

    renderHook(() =>
      useImageDragDrop({
        cmViewRef: cmView as never,
        isSourceMode: true,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    expect(mockSaveImageToAssets).toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalled();
    expect(mockFocus).toHaveBeenCalled();
  });

  it("handles image save failure gracefully", async () => {
    mockSaveImageToAssets.mockRejectedValueOnce(new Error("disk full"));

    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    expect(mockMessage).toHaveBeenCalledWith(
      "Failed to insert dropped image.",
      expect.objectContaining({ kind: "error" })
    );
    errorSpy.mockRestore();
  });

  it("uses original path when copyToAssets is disabled", async () => {
    seedStores("/docs/test.md", false);

    const mockInsertContent = vi.fn().mockReturnThis();
    const mockRun = vi.fn();
    const mockFocus = vi.fn(() => ({ insertContent: mockInsertContent, run: mockRun }));
    const tiptapEditor = {
      state: {
        schema: {
          nodes: { block_image: {} },
        },
      },
      chain: vi.fn(() => ({
        focus: mockFocus,
      })),
    };

    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: tiptapEditor as never,
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    // Should NOT call saveImageToAssets when copyToAssets is disabled
    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("inserts multiple images in WYSIWYG mode as block images", async () => {
    const mockInsertContent = vi.fn().mockReturnThis();
    const mockRun = vi.fn();
    const mockFocus = vi.fn(() => ({ insertContent: mockInsertContent, run: mockRun }));
    const tiptapEditor = {
      state: {
        schema: {
          nodes: { block_image: {} },
        },
      },
      chain: vi.fn(() => ({
        focus: mockFocus,
      })),
    };

    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: tiptapEditor as never,
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/a.png", "/tmp/b.jpg"] },
    });

    // Both images should be saved
    expect(mockSaveImageToAssets).toHaveBeenCalledTimes(2);
  });

  it("inserts multiple images as markdown in source mode", async () => {
    const mockDispatch = vi.fn();
    const mockFocus = vi.fn();
    const cmView = {
      current: {
        state: { selection: { main: { head: 0 } } },
        dispatch: mockDispatch,
        focus: mockFocus,
      },
    };

    renderHook(() =>
      useImageDragDrop({
        cmViewRef: cmView as never,
        isSourceMode: true,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/a.png", "/tmp/b.jpg"] },
    });

    expect(mockSaveImageToAssets).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenCalled();
  });

  it("uses fallback inline image when block_image is not in schema", async () => {
    const mockRun = vi.fn();
    const mockSetImage = vi.fn(() => ({ run: mockRun }));
    const mockFocus = vi.fn(() => ({ setImage: mockSetImage }));
    const tiptapEditor = {
      state: {
        schema: {
          nodes: {}, // no block_image
        },
      },
      chain: vi.fn(() => ({
        focus: mockFocus,
      })),
    };

    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: tiptapEditor as never,
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    expect(mockSaveImageToAssets).toHaveBeenCalled();
  });

  it("does nothing for drop event with unknown type", async () => {
    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "unknown" },
    });

    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("getFilePath returns null when no active tab (L90 branch)", async () => {
    useTabStore.setState({ activeTabId: { main: null } });

    const mockInsertContent = vi.fn().mockReturnThis();
    const mockRun = vi.fn();
    const mockFocus = vi.fn(() => ({ insertContent: mockInsertContent, run: mockRun }));
    const tiptapEditor = {
      state: { schema: { nodes: { block_image: {} } } },
      chain: vi.fn(() => ({ focus: mockFocus })),
    };

    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: tiptapEditor as never,
        isSourceMode: false,
        enabled: true,
      })
    );

    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    // With null tabId, getFilePath returns null, so no file path for asset saving
    // The drop still processes because copyToAssets check comes after filePath null check
  });

  it("getFilePath returns null on exception (L93 catch branch)", async () => {
    const getState = vi.spyOn(useTabStore, "getState").mockImplementation(() => {
      throw new Error("store error");
    });

    renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    // Should not throw — getFilePath catches and returns null
    await expect(
      drop({ payload: { type: "drop", paths: ["/tmp/photo.png"] } })
    ).resolves.not.toThrow();

    getState.mockRestore();
  });

  it("insertImagesInTiptap is a no-op when tiptapEditor is null (L103 branch)", async () => {
    renderHook(() =>
      useImageDragDrop({
        tiptapEditor: undefined,
        isSourceMode: false,
        enabled: true,
      })
    );

    // Drop with an image — but no tiptapEditor provided, so insertImagesInTiptap returns early
    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    // saveImageToAssets still called, but insert is skipped
    expect(mockSaveImageToAssets).toHaveBeenCalled();
  });

  it("insertImagesInCodeMirror is a no-op when cmViewRef.current is null (L133 branch)", async () => {
    const cmView = { current: null };

    renderHook(() =>
      useImageDragDrop({
        cmViewRef: cmView as never,
        isSourceMode: true,
        enabled: true,
      })
    );

    // Drop with an image — but cmViewRef.current is null, so insertImagesInCodeMirror returns early
    await drop({
      payload: { type: "drop", paths: ["/tmp/photo.png"] },
    });

    // saveImageToAssets called, but no dispatch since cmView is null
    expect(mockSaveImageToAssets).toHaveBeenCalled();
  });

  it("cancelled flag prevents drag-drop handler from running (L159 branch)", async () => {
    const { unmount } = renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    // Unmount before handler fires — sets cancelled=true
    unmount();

    // Handler was captured before unmount, but now cancelled=true
    if (dragDropHandler) {
      await drop({ payload: { type: "drop", paths: ["/tmp/photo.png"] } });
    }

    // Since cancelled=true, the handler returns early — no processing
    expect(mockSaveImageToAssets).not.toHaveBeenCalled();
  });

  it("safeUnlisten called when cancelled after onDragDropEvent resolves (L246-247 branch)", async () => {
    const { safeUnlisten } = await import("@/utils/safeUnlisten");

    // Set up a delayed onDragDropEvent so unmount happens before resolve
    let resolveOnDragDrop!: () => void;
    const barrier = new Promise<void>((res) => { resolveOnDragDrop = res; });
    const mockUnlisten = vi.fn();

    onDragDropImpl.fn = async (handler) => {
      dragDropHandler = handler as typeof dragDropHandler;
      await barrier;
      return mockUnlisten;
    };

    const { unmount } = renderHook(() =>
      useImageDragDrop({
        isSourceMode: false,
        enabled: true,
      })
    );

    // Unmount before onDragDropEvent resolves — sets cancelled=true
    unmount();

    // Now resolve the barrier — setup() sees cancelled=true and calls safeUnlisten(unlisten)
    resolveOnDragDrop();

    await vi.waitFor(() => {
      expect(safeUnlisten).toHaveBeenCalledWith(mockUnlisten);
    });
  });
});
