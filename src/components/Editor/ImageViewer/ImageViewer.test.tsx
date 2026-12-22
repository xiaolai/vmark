/**
 * Image viewer — modal behavior: open/close paths, focus, presets, wheel zoom,
 * drag pan, error state and hostile inputs.
 *
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx
 * @coordinates-with stores/imageViewerStore.ts
 * @module components/Editor/ImageViewer/ImageViewer.test
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import { ImageViewer } from "./ImageViewer";

const reset = () => useImageViewerStore.setState(useImageViewerStore.getInitialState(), true);

function openViewer(overrides: Partial<{ src: string; alt: string; trigger: HTMLElement | null }> = {}) {
  act(() => {
    useImageViewerStore.getState().open({
      src: "https://example.com/pic.png",
      alt: "Alt text",
      ...overrides,
    });
  });
}

function stageRect(width = 1000, height = 800) {
  return {
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function setStageSize(stage: HTMLElement, width = 1000, height = 800) {
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(stageRect(width, height));
}

function loadImage(naturalWidth = 800, naturalHeight = 600) {
  const img = screen.getByRole("img") as HTMLImageElement;
  Object.defineProperty(img, "naturalWidth", { value: naturalWidth, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: naturalHeight, configurable: true });
  fireEvent.load(img);
  return img;
}

function scaleOf(img: HTMLImageElement): number {
  const match = /scale\(([^)]+)\)/.exec(img.style.transform);
  return match ? Number(match[1]) : Number.NaN;
}

function offsetsOf(img: HTMLImageElement): { x: number; y: number } {
  // CSS serializes `translate(0px, 0px)` as `translate(0px)`, dropping a
  // zero Y component; both spellings must parse.
  const match = /translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\)/.exec(img.style.transform);
  if (!match) return { x: NaN, y: NaN };
  return { x: Number(match[1]), y: match[2] === undefined ? 0 : Number(match[2]) };
}

/** The rendered image rectangle in the 1000×800 stage's coordinates. */
function renderedRect(img: HTMLImageElement, stage = { width: 1000, height: 800 }) {
  const scale = scaleOf(img);
  const { x, y } = offsetsOf(img);
  const width = Number.parseFloat(img.style.width) * scale;
  const height = Number.parseFloat(img.style.height) * scale;
  const left = stage.width / 2 + x - width / 2;
  const top = stage.height / 2 + y - height / 2;
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function intersectsStage(
  rect: ReturnType<typeof renderedRect>,
  stage = { width: 1000, height: 800 },
): boolean {
  return (
    rect.right > 0 &&
    rect.left < stage.width &&
    rect.bottom > 0 &&
    rect.top < stage.height
  );
}

/** An app control outside the dialog, standing in for the editor surface. */
function mountUnderlyingControl(): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = "underlying editor control";
  document.body.appendChild(control);
  return control;
}

describe("ImageViewer", () => {
  beforeEach(reset);

  it("renders nothing while closed", () => {
    const { container } = render(<ImageViewer />);
    expect(container.innerHTML).toBe("");
  });

  it("opens a modal dialog labelled from i18n", () => {
    render(<ImageViewer />);
    openViewer();
    const dialog = screen.getByRole("dialog", { name: "Image viewer" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("vm-overlay__panel");
  });

  it("renders inside the editor container rather than portaling to body", () => {
    const host = document.createElement("div");
    host.className = "editor-container";
    document.body.appendChild(host);

    render(<ImageViewer />, { container: host });
    openViewer();

    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.querySelector(':scope > [role="dialog"]')).toBeNull();
    host.remove();
  });

  it("exposes Unicode/CJK alt text on the image", () => {
    render(<ImageViewer />);
    openViewer({ alt: "図の説明 — 中文说明" });
    expect(screen.getByAltText("図の説明 — 中文说明")).toBeInTheDocument();
  });

  it("moves focus into the dialog and restores it to the trigger on close", async () => {
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "trigger";
    document.body.appendChild(trigger);
    trigger.focus();

    render(<ImageViewer />);
    openViewer({ trigger });

    const close = screen.getByRole("button", { name: "Close" });
    await waitFor(() => expect(close).toHaveFocus());

    act(() => {
      useImageViewerStore.getState().close();
    });
    expect(trigger).toHaveFocus();
    trigger.remove();
  });

  it("traps Tab: from the last control it wraps to the first", async () => {
    const user = userEvent.setup();
    const underlying = mountUnderlyingControl();

    render(<ImageViewer />);
    openViewer();
    const close = screen.getByRole("button", { name: "Close" });
    const first = screen.getByRole("button", { name: "100%" });
    await waitFor(() => expect(close).toHaveFocus());

    await user.tab();

    expect(first).toHaveFocus();
    expect(underlying).not.toHaveFocus();
    underlying.remove();
  });

  it("traps Shift+Tab: from the first control it wraps to the last", async () => {
    const user = userEvent.setup();
    const underlying = mountUnderlyingControl();

    render(<ImageViewer />);
    openViewer();
    const close = screen.getByRole("button", { name: "Close" });
    const first = screen.getByRole("button", { name: "100%" });
    await waitFor(() => expect(close).toHaveFocus());

    first.focus();
    await user.tab({ shift: true });

    expect(close).toHaveFocus();
    expect(underlying).not.toHaveFocus();
    underlying.remove();
  });

  it("leaves Tab alone during IME composition", () => {
    render(<ImageViewer />);
    openViewer();
    const first = screen.getByRole("button", { name: "100%" });
    first.focus();

    fireEvent.keyDown(first, { key: "Tab", shiftKey: true, isComposing: true });

    expect(first).toHaveFocus();
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    render(<ImageViewer />);
    openViewer();
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(useImageViewerStore.getState().isOpen).toBe(false);
  });

  it("closes on a backdrop click but not on a click inside the panel", async () => {
    const user = userEvent.setup();
    const { container } = render(<ImageViewer />);
    openViewer();

    await user.click(screen.getByRole("button", { name: "200%" }));
    expect(useImageViewerStore.getState().isOpen).toBe(true);

    const backdrop = container.querySelector(".image-viewer-backdrop") as HTMLElement;
    fireEvent.click(backdrop);
    expect(useImageViewerStore.getState().isOpen).toBe(false);
  });

  it("closes from the close button", async () => {
    const user = userEvent.setup();
    render(<ImageViewer />);
    openViewer();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(useImageViewerStore.getState().isOpen).toBe(false);
  });

  it("changes scale from the preset buttons and marks the active preset", async () => {
    const user = userEvent.setup();
    const { container } = render(<ImageViewer />);
    openViewer();
    const stage = container.querySelector(".image-viewer-stage") as HTMLElement;
    setStageSize(stage);
    const img = loadImage(800, 600);

    await user.click(screen.getByRole("button", { name: "200%" }));
    expect(scaleOf(img)).toBe(2);
    expect(screen.getByRole("button", { name: "200%" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "400%" })).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: "400%" }));
    expect(scaleOf(img)).toBe(4);

    await user.click(screen.getByRole("button", { name: "100%" }));
    expect(scaleOf(img)).toBe(1);
  });

  it("Fit does not upscale a small image", async () => {
    const user = userEvent.setup();
    const { container } = render(<ImageViewer />);
    openViewer();
    setStageSize(container.querySelector(".image-viewer-stage") as HTMLElement);
    const img = loadImage(100, 100);

    await user.click(screen.getByRole("button", { name: "Fit" }));
    expect(scaleOf(img)).toBe(1);
  });

  it("fits a huge image below the wheel floor instead of clipping it", () => {
    const { container } = render(<ImageViewer />);
    openViewer();
    setStageSize(container.querySelector(".image-viewer-stage") as HTMLElement, 1000, 800);
    const img = loadImage(100_000, 100_000);

    // 100,000 px into a 1000×800 stage needs 0.008; the old 1% floor
    // rendered it 1000×1000 and clipped 200 px off the bottom.
    expect(scaleOf(img)).toBeCloseTo(0.008);
    const rect = renderedRect(img);
    expect(rect.width).toBeLessThanOrEqual(1000);
    expect(rect.height).toBeLessThanOrEqual(800);
  });

  it("wheel zoom is continuous and anchored at the pointer", () => {
    const { container } = render(<ImageViewer />);
    openViewer();
    const stage = container.querySelector(".image-viewer-stage") as HTMLElement;
    setStageSize(stage);
    const img = loadImage(800, 600);
    expect(scaleOf(img)).toBe(1);

    fireEvent.wheel(stage, { deltaY: -100, clientX: 500, clientY: 400 });
    expect(scaleOf(img)).toBeGreaterThan(1);
    // The pointer at the stage centre leaves the offset untouched.
    expect(img.style.transform).toMatch(/^translate\(0px\)/);

    fireEvent.wheel(stage, { deltaY: 100, clientX: 500, clientY: 400 });
    expect(scaleOf(img)).toBeCloseTo(1);
  });

  it.each([
    ["over the image", 800, 600, { x: 890, y: 690 }],
    ["over the empty stage", 100, 100, { x: 990, y: 790 }],
  ])(
    "keeps the image on screen when wheel-zooming %s far from centre",
    (_label, naturalWidth, naturalHeight, pointer) => {
      const { container } = render(<ImageViewer />);
      openViewer();
      const stage = container.querySelector(".image-viewer-stage") as HTMLElement;
      setStageSize(stage, 1000, 800);
      const img = loadImage(naturalWidth, naturalHeight);
      expect(scaleOf(img)).toBe(1);

      // Far right and far below centre. Without bounds this anchored 1×→4×
      // zoom pushed a small image off screen; a large one stopped hard at the
      // stage edge instead of easing there.
      fireEvent.wheel(stage, { deltaY: -924, clientX: pointer.x, clientY: pointer.y });

      const offsets = offsetsOf(img);
      expect(Number.isFinite(offsets.x)).toBe(true);
      expect(Number.isFinite(offsets.y)).toBe(true);
      expect(intersectsStage(renderedRect(img))).toBe(true);
    },
  );

  it("drags to pan when zoomed", () => {
    const { container } = render(<ImageViewer />);
    openViewer();
    const stage = container.querySelector(".image-viewer-stage") as HTMLElement;
    setStageSize(stage);
    const img = loadImage(800, 600);

    fireEvent.click(screen.getByRole("button", { name: "400%" }));
    expect(scaleOf(img)).toBe(4);

    fireEvent.pointerDown(stage, { button: 0, clientX: 500, clientY: 400, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 560, clientY: 430, pointerId: 1 });
    fireEvent.pointerUp(stage, { clientX: 560, clientY: 430, pointerId: 1 });

    expect(img.style.transform).toContain("translate(60px, 30px)");
  });

  it("shows an error state and hides the broken image when load fails, without throwing", () => {
    const { container } = render(<ImageViewer />);
    openViewer({ src: "asset://missing.png" });
    const img = container.querySelector("img") as HTMLImageElement;

    expect(() => fireEvent.error(img)).not.toThrow();
    expect(img).toHaveAttribute("hidden");
    expect(screen.getByRole("alert")).toHaveTextContent("Image could not be loaded");
    // The dialog and its close path still exist.
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("refits on window resize when preset is Fit, but keeps manual zoom presets", async () => {
    const user = userEvent.setup();
    const { container } = render(<ImageViewer />);
    openViewer();
    const stage = container.querySelector(".image-viewer-stage") as HTMLElement;
    const rectSpy = vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(stageRect(1000, 800));
    const img = loadImage(1600, 1200);
    expect(scaleOf(img)).toBeCloseTo(1000 / 1600);

    rectSpy.mockReturnValue(stageRect(800, 600));
    fireEvent(window, new Event("resize"));
    expect(scaleOf(img)).toBeCloseTo(800 / 1600);

    await user.click(screen.getByRole("button", { name: "200%" }));
    rectSpy.mockReturnValue(stageRect(400, 300));
    fireEvent(window, new Event("resize"));
    expect(scaleOf(img)).toBe(2);
  });

  it("keeps the viewer open when an inactive split pane unmounts, and closes when the trigger pane or last viewer unmounts", () => {
    const triggerA = document.createElement("img");
    document.body.appendChild(triggerA);
    const paneA = render(<ImageViewer />);
    const paneB = render(<ImageViewer />);
    openViewer({ trigger: triggerA });

    paneB.unmount();
    expect(useImageViewerStore.getState().isOpen).toBe(true);

    paneA.unmount();
    expect(useImageViewerStore.getState().isOpen).toBe(false);

    const triggerB = document.createElement("img");
    document.body.appendChild(triggerB);
    const paneA2 = render(<ImageViewer />);
    const paneB2 = render(<ImageViewer />);
    openViewer({ trigger: triggerB });
    triggerB.remove();
    paneB2.unmount();
    expect(useImageViewerStore.getState().isOpen).toBe(false);
    paneA2.unmount();
    triggerA.remove();
  });

  it("opens the newest request when opened repeatedly", () => {
    render(<ImageViewer />);
    act(() => {
      useImageViewerStore.getState().open({ src: "a.png", alt: "First" });
      useImageViewerStore.getState().open({ src: "b.png", alt: "Second" });
    });
    expect(screen.getByAltText("Second")).toBeInTheDocument();
    expect(screen.queryByAltText("First")).not.toBeInTheDocument();
  });

  it("does not throw when unmounted while open", () => {
    const { unmount } = render(<ImageViewer />);
    openViewer();
    expect(() => unmount()).not.toThrow();
  });
});
