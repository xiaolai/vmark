/**
 * Tests for the activatable image preview (Source-mode image viewer entry).
 *
 * The preview's loading/positioning behavior lives in ImagePreviewView.test.ts;
 * this file covers only the button affordance: ARIA, pointer events, click and
 * keyboard activation, and clearing the affordance on hide / type change.
 */

import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { AnchorRect } from "@/utils/popupPosition";
import { bindHostDocument } from "@/plugins/shared/hostDocument";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(() => Promise.resolve("/test/dir")),
  join: vi.fn((...parts: string[]) => Promise.resolve(parts.join("/"))),
}));

bindHostDocument({ currentWindowLabel: () => "main", activeFilePath: () => "/test/doc.md" });

import { ImagePreviewView } from "../ImagePreviewView";

HTMLMediaElement.prototype.pause = vi.fn();

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const createMockRect = (overrides: Partial<DOMRect> = {}): DOMRect => ({
  top: 100,
  left: 50,
  bottom: 120,
  right: 200,
  width: 150,
  height: 20,
  x: 50,
  y: 100,
  toJSON: () => ({}),
  ...overrides,
});

function createEditorContainer(): HTMLElement {
  const container = document.createElement("div");
  container.className = "editor-container";
  container.style.position = "relative";
  container.getBoundingClientRect = () =>
    createMockRect({ top: 100, left: 50, bottom: 600, right: 800, width: 750, height: 500 });

  const editorDom = document.createElement("div");
  editorDom.className = "ProseMirror";
  editorDom.getBoundingClientRect = () =>
    createMockRect({ top: 100, left: 50, bottom: 600, right: 800, width: 750, height: 500 });
  container.appendChild(editorDom);

  document.body.appendChild(container);
  return container;
}

describe("ImagePreviewView image activation", () => {
  let container: HTMLElement;
  const anchorRect: AnchorRect = { top: 200, left: 150, bottom: 220, right: 250 };

  beforeEach(() => {
    document.body.innerHTML = "";
    container = createEditorContainer();
  });

  afterEach(() => container.remove());

  function showActivatable(view: ImagePreviewView, onActivate = vi.fn(), label = "View Image…") {
    const editorDom = container.querySelector(".ProseMirror") as HTMLElement;
    view.show("https://example.com/image.png", anchorRect, editorDom, "image", {
      label,
      onActivate,
    });
    return { editorDom, onActivate };
  }

  it("makes an activatable image a labelled, focusable button", async () => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    expect(popup.getAttribute("role")).toBe("button");
    expect(popup.getAttribute("tabindex")).toBe("0");
    expect(popup.getAttribute("aria-label")).toBe("View Image…");
    expect(popup.classList.contains("image-preview-popup--clickable")).toBe(true);
    expect(popup.classList.contains("image-preview-popup--interactive")).toBe(false);

    popup.click();
    expect(onActivate).toHaveBeenCalledWith("https://example.com/image.png");

    view.destroy();
  });

  it.each(["Enter", " "])("activates with %j from the keyboard", async (key) => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    popup.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    expect(onActivate).toHaveBeenCalledWith("https://example.com/image.png");

    view.destroy();
  });

  it("ignores other keys", async () => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    popup.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(onActivate).not.toHaveBeenCalled();

    view.destroy();
  });

  it("does not activate twice on rapid repeat clicks", async () => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    popup.click();
    popup.click();

    expect(onActivate).toHaveBeenCalledTimes(1);

    view.destroy();
  });

  it("does not activate while the source is unresolved", async () => {
    const view = new ImagePreviewView();
    const onActivate = vi.fn();
    const editorDom = container.querySelector(".ProseMirror") as HTMLElement;

    view.show("   ", anchorRect, editorDom, "image", { label: "View Image…", onActivate });

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    popup.click();

    expect(onActivate).not.toHaveBeenCalled();

    view.destroy();
  });

  it("activates with a data: URL source", async () => {
    const view = new ImagePreviewView();
    const onActivate = vi.fn();
    const editorDom = container.querySelector(".ProseMirror") as HTMLElement;

    view.show("data:image/png;base64,abc", anchorRect, editorDom, "image", {
      label: "View Image…",
      onActivate,
    });
    await vi.advanceTimersByTimeAsync(0);

    (container.querySelector(".image-preview-popup") as HTMLElement).click();
    expect(onActivate).toHaveBeenCalledWith("data:image/png;base64,abc");

    view.destroy();
  });

  it("forwards pointer enter and leave to the activation owner", async () => {
    const view = new ImagePreviewView();
    const onPointerEnter = vi.fn();
    const onPointerLeave = vi.fn();
    const editorDom = container.querySelector(".ProseMirror") as HTMLElement;

    view.show("https://example.com/image.png", anchorRect, editorDom, "image", {
      label: "View Image…",
      onActivate: vi.fn(),
      onPointerEnter,
      onPointerLeave,
    });
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    popup.dispatchEvent(new MouseEvent("mouseenter"));
    popup.dispatchEvent(new MouseEvent("mouseleave"));

    expect(onPointerEnter).toHaveBeenCalledTimes(1);
    expect(onPointerLeave).toHaveBeenCalledTimes(1);

    view.destroy();
  });

  it("drops the button semantics and activation on hide", async () => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    view.hide();

    expect(popup.getAttribute("role")).toBeNull();
    expect(popup.getAttribute("tabindex")).toBeNull();
    expect(popup.getAttribute("aria-label")).toBeNull();
    expect(popup.classList.contains("image-preview-popup--clickable")).toBe(false);

    popup.click();
    expect(onActivate).not.toHaveBeenCalled();

    view.destroy();
  });

  it("does not make a video preview a button even when activation is supplied", async () => {
    const view = new ImagePreviewView();
    const onActivate = vi.fn();
    const editorDom = container.querySelector(".ProseMirror") as HTMLElement;

    view.show("https://example.com/clip.mp4", anchorRect, editorDom, "video", {
      label: "View Image…",
      onActivate,
    });
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    expect(popup.getAttribute("role")).toBeNull();
    expect(popup.classList.contains("image-preview-popup--clickable")).toBe(false);
    expect(popup.classList.contains("image-preview-popup--interactive")).toBe(true);

    popup.click();
    expect(onActivate).not.toHaveBeenCalled();

    view.destroy();
  });

  it("drops activation when updateContent switches to a non-image type", async () => {
    const view = new ImagePreviewView();
    const { onActivate } = showActivatable(view);
    await vi.advanceTimersByTimeAsync(0);

    const popup = container.querySelector(".image-preview-popup") as HTMLElement;
    view.updateContent("https://example.com/clip.mp4", undefined, "video");

    expect(popup.classList.contains("image-preview-popup--clickable")).toBe(false);
    popup.click();
    expect(onActivate).not.toHaveBeenCalled();

    view.destroy();
  });
});

