/**
 * Source image preview — click-to-viewer entry tests.
 *
 * Covers the activation handed to the preview (cursor and hover), the
 * Source-mode wording of the accessible name, and the pointer-exit grace that
 * lets the pointer reach the clickable preview.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

const mockHide = vi.fn();
const mockShow = vi.fn();
const mockIsVisible = vi.fn(() => false);
const mockUpdateContent = vi.fn();
const mockHideImagePreview = vi.fn();

vi.mock("@/plugins/imagePreview/ImagePreviewView", () => ({
  getImagePreviewView: () => ({
    hide: mockHide,
    show: mockShow,
    isVisible: mockIsVisible,
    updateContent: mockUpdateContent,
  }),
  hideImagePreview: (...args: unknown[]) => mockHideImagePreview(...args),
}));

let mockIsOpen = false;
const subscribers = new Set<(state: { isOpen: boolean }) => void>();

// The media popup state is passed to the factory now, not imported by it.
const mockMediaPopup = {
  getState: () => ({ isOpen: mockIsOpen }),
  subscribe: (cb: (state: { isOpen: boolean }) => void) => {
    subscribers.add(cb);
    return () => subscribers.delete(cb);
  },
} as never;

const mockGetMediaType = vi.fn<(path: string) => "image" | "video" | "audio" | null>(() => "image");
vi.mock("@/utils/mediaPathDetection", () => ({
  getMediaType: (...args: unknown[]) => mockGetMediaType(args[0] as string),
}));

import { createSourceImagePreviewPlugin } from "../sourceImagePreview";
import { bindHostPopups, resetHostPopups } from "@/plugins/shared/hostPopups";
import i18n from "@/i18n";

async function flushRaf(): Promise<void> {
  // jsdom 31.3 schedules animation frames through setTimeout (its
  // RenderingScheduler), so when setTimeout is faked for the grace timer,
  // advance the fake clock one 60fps frame instead of awaiting a real timer.
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(17);
  else await new Promise((r) => requestAnimationFrame(r));
}

function createView(content: string, cursorPos: number): EditorView {
  const state = EditorState.create({
    doc: content,
    selection: { anchor: cursorPos },
    extensions: [createSourceImagePreviewPlugin(mockMediaPopup)],
  });
  return new EditorView({
    state,
    parent: document.createElement("div"),
  });
}

describe("sourceImagePreview click-to-viewer entry", () => {
  let coordsSpy: ReturnType<typeof vi.spyOn>;
  let activeView: EditorView | null = null;
  const onImageViewer = vi.fn();

  beforeAll(() => {
    coordsSpy = vi.spyOn(EditorView.prototype, "coordsAtPos").mockReturnValue({
      top: 100,
      left: 50,
      bottom: 120,
      right: 200,
    });
  });

  afterAll(() => {
    coordsSpy.mockRestore();
  });

  beforeEach(() => {
    // Only the plugin's grace timer; flushRaf advances jsdom's setTimeout-driven frames.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockIsOpen = false;
    subscribers.clear();
    mockHide.mockClear();
    mockHideImagePreview.mockClear();
    mockShow.mockClear();
    mockIsVisible.mockClear();
    mockIsVisible.mockReturnValue(false);
    mockUpdateContent.mockClear();
    mockGetMediaType.mockClear();
    mockGetMediaType.mockReturnValue("image");
    coordsSpy.mockClear();
    onImageViewer.mockClear();
    bindHostPopups({ openImageViewer: onImageViewer });
  });

  afterEach(() => {
    activeView?.destroy();
    activeView = null;
    resetHostPopups();
    vi.useRealTimers();
  });

  it("passes a localized activation to a cursor-based image preview", async () => {
    activeView = createView("![alt text](image.png)", 5);
    await flushRaf();

    expect(mockShow).toHaveBeenCalled();
    const activation = mockShow.mock.calls[0]![4] as {
      label: string;
      onActivate: (src: string) => void;
    };
    expect(activation.label).toBe(i18n.t("editor:imageMenu.viewImage"));

    activation.onActivate("asset://img.png");
    expect(onImageViewer).toHaveBeenCalledWith({
      src: "asset://img.png",
      alt: "alt text",
      trigger: activeView!.contentDOM,
    });
  });

  it("does not pass an activation for video or audio previews", async () => {
    mockGetMediaType.mockReturnValue("video");
    activeView = createView("![clip](clip.mp4)", 5);
    await flushRaf();

    expect(mockShow).toHaveBeenCalled();
    expect(mockShow.mock.calls[0]![4]).toBeNull();
  });

  it("passes an activation for hover previews too", async () => {
    activeView = createView("text ![alt](image.png) end", 0);
    await flushRaf();

    const posAtCoordsSpy = vi.spyOn(activeView, "posAtCoords").mockReturnValue(7);
    activeView.dom.dispatchEvent(new MouseEvent("mousemove", {
      clientX: 50, clientY: 10, bubbles: true,
    }));

    expect(mockShow).toHaveBeenCalled();
    const activation = mockShow.mock.calls.at(-1)![4] as {
      onActivate: (src: string) => void;
    };
    activation.onActivate("asset://img.png");
    expect(onImageViewer).toHaveBeenCalledWith({
      src: "asset://img.png",
      alt: "alt",
      trigger: activeView.contentDOM,
    });

    posAtCoordsSpy.mockRestore();
  });

  it("hides the hover preview when the pointer leaves without entering it", async () => {
    activeView = createView("text ![alt](image.png) end", 0);
    await flushRaf();

    const posAtCoordsSpy = vi.spyOn(activeView, "posAtCoords").mockReturnValue(7);
    activeView.dom.dispatchEvent(new MouseEvent("mousemove", {
      clientX: 50, clientY: 10, bubbles: true,
    }));
    mockHideImagePreview.mockClear();

    activeView.dom.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    expect(mockHideImagePreview).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(250);
    expect(mockHideImagePreview).toHaveBeenCalled();

    posAtCoordsSpy.mockRestore();
  });

  it("keeps the hover preview while the pointer is over it", async () => {
    activeView = createView("text ![alt](image.png) end", 0);
    await flushRaf();

    const posAtCoordsSpy = vi.spyOn(activeView, "posAtCoords").mockReturnValue(7);
    activeView.dom.dispatchEvent(new MouseEvent("mousemove", {
      clientX: 50, clientY: 10, bubbles: true,
    }));
    const activation = mockShow.mock.calls.at(-1)![4] as {
      onPointerEnter: () => void;
      onPointerLeave: () => void;
    };
    mockHideImagePreview.mockClear();

    activeView.dom.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    activation.onPointerEnter();
    await vi.advanceTimersByTimeAsync(250);
    expect(mockHideImagePreview).not.toHaveBeenCalled();

    // Leaving a hover-only preview retires it after the grace period, so the
    // pointer can still bounce back into it.
    activation.onPointerLeave();
    expect(mockHideImagePreview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(mockHideImagePreview).toHaveBeenCalled();

    posAtCoordsSpy.mockRestore();
  });

  it("keeps the cursor-based preview when the pointer leaves the floating preview", async () => {
    activeView = createView("![alt text](image.png)", 5);
    await flushRaf();
    expect(mockShow).toHaveBeenCalled();

    const activation = mockShow.mock.calls[0]![4] as {
      onPointerEnter: () => void;
      onPointerLeave: () => void;
    };
    mockHideImagePreview.mockClear();
    mockShow.mockClear();
    mockUpdateContent.mockClear();

    activation.onPointerEnter();
    activation.onPointerLeave();

    // A cursor preview does not depend on the pointer; it survives the exit.
    expect(mockHideImagePreview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(mockHideImagePreview).not.toHaveBeenCalled();

    // And the cursor range is still intact: hovering another position does not
    // take the preview over.
    const posAtCoordsSpy = vi.spyOn(activeView, "posAtCoords").mockReturnValue(5);
    activeView.dom.dispatchEvent(new MouseEvent("mousemove", {
      clientX: 50, clientY: 10, bubbles: true,
    }));
    expect(mockShow).not.toHaveBeenCalled();
    expect(mockUpdateContent).not.toHaveBeenCalled();

    posAtCoordsSpy.mockRestore();
  });

  it("does not open the viewer for a non-media image path", async () => {
    mockGetMediaType.mockReturnValue(null);
    activeView = createView("![doc](file.pdf)", 5);
    await flushRaf();

    expect(mockShow).not.toHaveBeenCalled();
    expect(onImageViewer).not.toHaveBeenCalled();
  });
});
