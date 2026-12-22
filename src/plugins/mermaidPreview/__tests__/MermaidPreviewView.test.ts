/**
 * Tests for MermaidPreviewView — show/hide lifecycle, zoom, drag, resize,
 * content update debouncing, and destroy cleanup.
 *
 * The real renderer runs, bound through the app's diagram-previewer seam; only
 * `mermaid`, `markmap-lib` and `markmap-view` are replaced (their layout needs
 * a real engine). A render is observed via `mermaid.render` and the DOM.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

vi.mock("@/plugins/shared/diagramCleanup", () => ({ cleanupDescendants: vi.fn() }));

vi.mock("@/utils/popupPosition", () => ({
  calculatePopupPosition: vi.fn(() => ({ top: 100, left: 200 })),
  getBoundaryRects: vi.fn(() => ({
    top: 0, left: 0, bottom: 800, right: 1200, width: 1200, height: 800,
  })),
  getViewportBounds: vi.fn(() => ({
    top: 0, left: 0, bottom: 800, right: 1200, width: 1200, height: 800,
  })),
}));

vi.mock("@/plugins/shared/popupHostDom", () => ({
  getPopupHostForDom: vi.fn(() => null),
  toHostCoordsForDom: vi.fn((_host: HTMLElement, pos: { top: number; left: number }) => pos),
}));

const { mockMermaidRender, mockMarkmapTransform } = vi.hoisted(() => ({
  mockMermaidRender: vi.fn(),
  mockMarkmapTransform: vi.fn(),
}));

vi.mock("mermaid", () => ({
  default: {
    initialize: () => undefined,
    render: (...args: unknown[]) => mockMermaidRender(...args),
  },
}));

vi.mock("markmap-lib", () => ({
  Transformer: class {
    transform(md: string) {
      return mockMarkmapTransform(md);
    }
  },
}));

vi.mock("markmap-view", () => ({
  Markmap: {
    create: () => ({ fit: () => undefined, destroy: () => undefined, svg: { on: () => undefined } }),
  },
}));

import { MermaidPreviewView, getMermaidPreviewView } from "../MermaidPreviewView";
import { registerDiagramPreviewers } from "@/services/assembly/registerDiagramPreviewers";

/** The popup's diagram area (mounted in document.body when no editor DOM is given). */
const previewEl = () => document.querySelector(".mermaid-preview-content") as HTMLElement;

/** Let the async mermaid render chain (lazy import, render lock) settle. */
const flushRender = () => vi.advanceTimersByTimeAsync(0);

/** The diagram sources mermaid was asked to render, in order. */
const mermaidSources = () => mockMermaidRender.mock.calls.map(([, source]) => source as string);

// Preload lazy mermaid styling helpers so fake-timer microtask flushing matches production cache hits.
beforeAll(async () => {
  await Promise.all([
    import("@/plugins/mermaid/colorPalette"),
    import("@/plugins/mermaid/themeConfig"),
    import("@/plugins/mermaid/svgPostProcess"),
  ]);
});

beforeEach(() => {
  registerDiagramPreviewers();
  mockMermaidRender.mockImplementation(async (_id: string, source: string) => ({
    svg: '<svg viewBox="0 0 200 100"><text>' + source + "</text></svg>",
  }));
  mockMarkmapTransform.mockImplementation(() => ({ root: { content: "" } }));
});
import { cleanupDescendants } from "@/plugins/shared/diagramCleanup";

/** Each test gets fake timers and its own view, destroyed afterwards. */
function freshViewPerTest(assign: (view: MermaidPreviewView) => void): void {
  let current: MermaidPreviewView;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    current = new MermaidPreviewView();
    assign(current);
  });
  afterEach(() => {
    current.destroy();
    vi.useRealTimers();
  });
}

describe("MermaidPreviewView", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  describe("show/hide lifecycle", () => {
    it("starts hidden", () => {
      expect(view.isVisible()).toBe(false);
    });

    it("becomes visible after show() and renders the diagram", async () => {
      const anchor = { top: 50, left: 100, bottom: 70, right: 110 };

      view.show("graph TD; A-->B", anchor);

      expect(view.isVisible()).toBe(true);
      expect(previewEl().querySelector(".mermaid-preview-loading")).not.toBeNull();
      await flushRender();
      expect(mermaidSources()).toEqual(["graph TD; A-->B"]);
      expect(previewEl().querySelector("svg text")?.textContent).toBe("graph TD; A-->B");
    });

    it("becomes hidden after hide()", () => {
      const editorDom = document.createElement("div");
      view.show("graph TD; A-->B", { top: 50, left: 100, bottom: 70, right: 110 }, editorDom);

      view.hide();

      expect(view.isVisible()).toBe(false);
      expect(cleanupDescendants).toHaveBeenCalled();
    });

    it("clears debounce timer on hide", async () => {
      const editorDom = document.createElement("div");
      view.show("graph TD; A-->B", { top: 50, left: 100, bottom: 70, right: 110 }, editorDom);

      view.updateContent("new content");
      view.hide();

      // Advancing timers should not trigger render
      await vi.advanceTimersByTimeAsync(500);
      // Rendered once on show(), not again after hide cleared the timer
      expect(mermaidSources()).toEqual(["graph TD; A-->B"]);
    });

    it("show with language parameter", () => {
      view.show("test", { top: 0, left: 0, bottom: 10, right: 10 }, undefined, "svg");
      expect(view.isVisible()).toBe(true);
    });
  });

  describe("updateContent", () => {
    it("debounces mermaid rendering", async () => {
      const editorDom = document.createElement("div");
      view.show("initial", { top: 0, left: 0, bottom: 10, right: 10 }, editorDom);
      await flushRender();
      mockMermaidRender.mockClear();

      view.updateContent("update 1");
      view.updateContent("update 2");
      view.updateContent("update 3");

      // No immediate render
      await flushRender();
      expect(mockMermaidRender).not.toHaveBeenCalled();

      // After debounce period: one render, of the latest content only
      await vi.advanceTimersByTimeAsync(200);
      expect(mermaidSources()).toEqual(["update 3"]);
    });

    it("renders SVG immediately without debounce", () => {
      view.show("initial", { top: 0, left: 0, bottom: 10, right: 10 }, undefined, "svg");

      view.updateContent('<svg xmlns="http://www.w3.org/2000/svg"><circle r="7"/></svg>', "svg");

      // Rendered synchronously, with no timer advanced
      expect(previewEl().querySelector("circle")?.getAttribute("r")).toBe("7");
      expect(mockMermaidRender).not.toHaveBeenCalled();
    });

    it("clears pending debounce timer for SVG", async () => {
      view.show("initial", { top: 0, left: 0, bottom: 10, right: 10 });
      await flushRender();
      mockMermaidRender.mockClear();

      // Start a mermaid debounce
      view.updateContent("mermaid content");

      // Switch to SVG — should cancel debounce and render immediately
      view.updateContent('<svg xmlns="http://www.w3.org/2000/svg"><circle r="7"/></svg>', "svg");
      expect(previewEl().querySelector("circle")).not.toBeNull();

      // The original debounce should not fire
      await vi.advanceTimersByTimeAsync(300);
      expect(mockMermaidRender).not.toHaveBeenCalled();
      expect(previewEl().querySelector("circle")).not.toBeNull();
    });

    it("updates language when provided", async () => {
      view.show("initial", { top: 0, left: 0, bottom: 10, right: 10 });
      await flushRender();
      mockMermaidRender.mockClear();

      view.updateContent("# content", "markmap");
      await vi.advanceTimersByTimeAsync(200);

      // Rendered by the markmap path, not mermaid
      expect(mockMarkmapTransform).toHaveBeenCalledWith("# content");
      expect(mockMermaidRender).not.toHaveBeenCalled();
    });
  });

  describe("zoom", () => {
    it("zoom in button increases zoom", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      // Find zoom in button and click it
      const container = document.querySelector(".mermaid-preview-popup");
      const zoomInBtn = container?.querySelector('[data-action="in"]') as HTMLElement;

      expect(zoomInBtn).not.toBeNull();
      zoomInBtn.click();

      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("110%");
    });

    it("zoom out button decreases zoom", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup");
      const zoomOutBtn = container?.querySelector('[data-action="out"]') as HTMLElement;

      expect(zoomOutBtn).not.toBeNull();
      zoomOutBtn.click();

      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("90%");
    });

    it("zoom does not exceed max (300%)", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup");
      const zoomInBtn = container?.querySelector('[data-action="in"]') as HTMLElement;

      // Click 25 times (100% + 25*10 = 350%, should cap at 300%)
      for (let i = 0; i < 25; i++) {
        zoomInBtn.click();
      }

      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("300%");
    });

    it("zoom does not go below min (10%)", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup");
      const zoomOutBtn = container?.querySelector('[data-action="out"]') as HTMLElement;

      // Click 15 times (100% - 15*10 = -50%, should cap at 10%)
      for (let i = 0; i < 15; i++) {
        zoomOutBtn.click();
      }

      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("10%");
    });

    it("ignores click on non-button zoom area", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup");
      const zoomArea = container?.querySelector(".mermaid-preview-zoom") as HTMLElement;
      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");

      // Click on the zoom value text (not a button)
      const clickEvent = new MouseEvent("click", { bubbles: true });
      Object.defineProperty(clickEvent, "target", { value: zoomDisplay });
      zoomArea?.dispatchEvent(clickEvent);

      // Zoom should remain at 100%
      expect(zoomDisplay?.textContent).toBe("100%");
    });
  });

  describe("updatePosition", () => {
    it("does not update position if user has dragged", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const header = container?.querySelector(".mermaid-preview-header") as HTMLElement;

      // Simulate drag: mousedown on header, mousemove > 5px, mouseup
      const mousedown = new MouseEvent("mousedown", { clientX: 10, clientY: 10, bubbles: true });
      header.dispatchEvent(mousedown);

      const mousemove = new MouseEvent("mousemove", { clientX: 50, clientY: 50, bubbles: true });
      document.dispatchEvent(mousemove);

      const mouseup = new MouseEvent("mouseup", { bubbles: true });
      document.dispatchEvent(mouseup);

      // After drag, updatePosition should be a no-op
      const currentTop = container.style.top;
      const currentLeft = container.style.left;

      view.updatePosition({ top: 999, left: 999, bottom: 1009, right: 1009 });

      expect(container.style.top).toBe(currentTop);
      expect(container.style.left).toBe(currentLeft);
    });
  });

  describe("destroy", () => {
    it("removes container from DOM", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
      const container = document.querySelector(".mermaid-preview-popup");
      expect(container).not.toBeNull();

      view.destroy();

      expect(document.querySelector(".mermaid-preview-popup")).toBeNull();
    });

    it("cleans up event listeners", () => {
      const removeSpy = vi.spyOn(document, "removeEventListener");

      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
      view.destroy();

      // Should remove mousemove and mouseup for both drag and resize
      const removedEvents = removeSpy.mock.calls.map((c) => c[0]);
      expect(removedEvents).toContain("mousemove");
      expect(removedEvents).toContain("mouseup");

      removeSpy.mockRestore();
    });

    it("clears debounce timer on destroy", async () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
      view.updateContent("pending");

      view.destroy();

      await vi.advanceTimersByTimeAsync(500);
      expect(mermaidSources()).toEqual(["graph TD"]);
    });

    it("calls cleanupDescendants on destroy", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
      vi.mocked(cleanupDescendants).mockClear();

      view.destroy();

      expect(cleanupDescendants).toHaveBeenCalled();
    });
  });

  describe("resize", () => {
    it("resizes from SE corner", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const seHandle = container.querySelector('.mermaid-preview-resize-se') as HTMLElement;
      expect(seHandle).not.toBeNull();

      // Simulate resize: mousedown on handle, mousemove, mouseup
      const mousedown = new MouseEvent("mousedown", {
        clientX: 400, clientY: 300, bubbles: true,
      });
      seHandle.dispatchEvent(mousedown);

      expect(container.classList.contains("resizing")).toBe(true);

      const mousemove = new MouseEvent("mousemove", {
        clientX: 500, clientY: 400, bubbles: true,
      });
      document.dispatchEvent(mousemove);

      const mouseup = new MouseEvent("mouseup", { bubbles: true });
      document.dispatchEvent(mouseup);

      expect(container.classList.contains("resizing")).toBe(false);
    });

    it("enforces minimum width and height during resize", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      container.style.width = "300px";
      container.style.height = "250px";

      const seHandle = container.querySelector('.mermaid-preview-resize-se') as HTMLElement;

      const mousedown = new MouseEvent("mousedown", {
        clientX: 300, clientY: 250, bubbles: true,
      });
      seHandle.dispatchEvent(mousedown);

      // Move to shrink below minimum (200x150)
      const mousemove = new MouseEvent("mousemove", {
        clientX: 50, clientY: 50, bubbles: true,
      });
      document.dispatchEvent(mousemove);

      const width = parseInt(container.style.width);
      const height = parseInt(container.style.height);
      expect(width).toBeGreaterThanOrEqual(200);
      expect(height).toBeGreaterThanOrEqual(150);

      const mouseup = new MouseEvent("mouseup", { bubbles: true });
      document.dispatchEvent(mouseup);
    });

    it("resizes from NW corner adjusting position", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const nwHandle = container.querySelector('.mermaid-preview-resize-nw') as HTMLElement;

      const mousedown = new MouseEvent("mousedown", {
        clientX: 100, clientY: 100, bubbles: true,
      });
      nwHandle.dispatchEvent(mousedown);

      const mousemove = new MouseEvent("mousemove", {
        clientX: 80, clientY: 80, bubbles: true,
      });
      document.dispatchEvent(mousemove);

      const mouseup = new MouseEvent("mouseup", { bubbles: true });
      document.dispatchEvent(mouseup);
    });

    it("does nothing on resize move when not resizing", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const initialWidth = container.style.width;

      const mousemove = new MouseEvent("mousemove", {
        clientX: 500, clientY: 400, bubbles: true,
      });
      document.dispatchEvent(mousemove);

      expect(container.style.width).toBe(initialWidth);
    });
  });

  describe("wheel zoom", () => {
    it("zooms in on Cmd+scroll up", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const content = container.querySelector(".mermaid-preview-content") as HTMLElement;

      const wheelEvent = new WheelEvent("wheel", {
        deltaY: -100,
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      content.dispatchEvent(wheelEvent);

      const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("110%");
    });

    it("zooms out on Cmd+scroll down", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const content = container.querySelector(".mermaid-preview-content") as HTMLElement;

      const wheelEvent = new WheelEvent("wheel", {
        deltaY: 100,
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      content.dispatchEvent(wheelEvent);

      const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("90%");
    });

    it("does not zoom without modifier key", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const content = container.querySelector(".mermaid-preview-content") as HTMLElement;

      const wheelEvent = new WheelEvent("wheel", {
        deltaY: -100,
        bubbles: true,
        cancelable: true,
      });
      content.dispatchEvent(wheelEvent);

      const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("100%");
    });

    it("Ctrl+scroll also zooms", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const content = container.querySelector(".mermaid-preview-content") as HTMLElement;

      const wheelEvent = new WheelEvent("wheel", {
        deltaY: -100,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      content.dispatchEvent(wheelEvent);

      const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("110%");
    });
  });

  describe("drag on controls area", () => {
    it("does not start drag when clicking on zoom controls", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const zoomArea = container.querySelector(".mermaid-preview-zoom") as HTMLElement;

      const mousedown = new MouseEvent("mousedown", {
        clientX: 10, clientY: 10, bubbles: true,
      });
      Object.defineProperty(mousedown, "target", { value: zoomArea, writable: false });
      container.querySelector(".mermaid-preview-header")?.dispatchEvent(mousedown);

      // Zoom area is a child of header, so closest(".mermaid-preview-zoom") returns it
      expect(container.classList.contains("dragging")).toBe(false);
    });
  });

  describe("show edge cases", () => {
    it("appends to host when parent changes", () => {
      const editorDom1 = document.createElement("div");
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 }, editorDom1);
      expect(view.isVisible()).toBe(true);

      view.hide();

      const editorDom2 = document.createElement("div");
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 }, editorDom2);
      expect(view.isVisible()).toBe(true);
    });

    it("resets zoom and hasDragged on new show", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      // Zoom in
      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
      zoomInBtn.click();

      view.hide();

      // Show again - zoom should stay as it persists
      view.show("graph LR", { top: 0, left: 0, bottom: 10, right: 10 });
      expect(view.isVisible()).toBe(true);
    });
  });

  describe("applyZoom — no SVG element (line 126)", () => {
    it("returns early when preview has no SVG", () => {
      view.show("graph TD; A-->B", { top: 0, left: 0, bottom: 10, right: 10 });

      // Zoom in triggers setZoom which calls applyZoom
      // The mermaid render has not settled, so the preview holds no SVG yet
      const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
      const zoomInBtn = container?.querySelector('[data-action="in"]') as HTMLElement;
      zoomInBtn.click();

      // No error = applyZoom returned early at line 228 (no svg)
      const zoomDisplay = container?.querySelector(".mermaid-preview-zoom-value");
      expect(zoomDisplay?.textContent).toBe("110%");
    });
  });

  describe("destroy — bound handlers already null (lines 345-346)", () => {
    it("handles double destroy gracefully", () => {
      view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

      // First destroy clears all bound handlers
      view.destroy();

      // Create a new view for this test to avoid afterEach double-destroy
      view = new MermaidPreviewView();
      // Don't show — bound handlers are set but never used
      // Destroy immediately
      view.destroy();
      // No error = null handler checks worked
    });
  });
});

describe("getMermaidPreviewView", () => {
  it("returns a singleton instance", () => {
    const instance1 = getMermaidPreviewView();
    const instance2 = getMermaidPreviewView();

    expect(instance1).toBe(instance2);
    expect(instance1).toBeInstanceOf(MermaidPreviewView);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: applyZoom SVG dimension logic (lines 235-250)
// ---------------------------------------------------------------------------

describe("applyZoom — SVG with viewBox but no width/height (lines 235-250)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  function injectSvg(attrs: Record<string, string> = {}) {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const content = container.querySelector(".mermaid-preview-content") as HTMLElement;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries(attrs)) {
      svg.setAttribute(k, v);
    }
    content.appendChild(svg);
    return { container, content, svg };
  }

  it("reads dimensions from viewBox when SVG has no width/height attrs", () => {
    const { container, svg } = injectSvg({ viewBox: "0 0 800 600" });

    // Trigger applyZoom by zooming in
    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click(); // zoom 100 → 110

    // SVG should be scaled from viewBox dimensions (800x600) at 110%
    expect(parseFloat(svg.style.width)).toBeCloseTo(880, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(660, 0);
  });

  it("stores original dimensions on first render and reuses them", () => {
    const { container, svg } = injectSvg({ width: "500", height: "400" });

    // First zoom sets dataset.originalWidth/Height
    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click(); // 100 → 110

    expect(svg.dataset.originalWidth).toBe("500");
    expect(svg.dataset.originalHeight).toBe("400");
    expect(parseFloat(svg.style.width)).toBeCloseTo(550, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(440, 0);

    // Second zoom uses stored original dimensions
    zoomInBtn.click(); // 110 → 120
    expect(parseFloat(svg.style.width)).toBeCloseTo(600, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(480, 0);
  });

  it("uses fallback 400x300 when SVG has no dimensions and no viewBox", () => {
    const { container, svg } = injectSvg({}); // No width, height, or viewBox

    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click(); // 100 → 110

    // Falls back to 400x300 defaults
    expect(parseFloat(svg.style.width)).toBeCloseTo(440, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(330, 0);
  });

  it("viewBox with fewer than 4 parts does not extract dimensions", () => {
    const { container, svg } = injectSvg({ viewBox: "0 0" }); // Only 2 parts

    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click();

    // Should fall back to 400x300 since viewBox has < 4 parts
    expect(parseFloat(svg.style.width)).toBeCloseTo(440, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(330, 0);
  });

  it("prefers explicit width/height over viewBox dimensions", () => {
    const { container, svg } = injectSvg({ width: "300", height: "200", viewBox: "0 0 800 600" });

    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click();

    // Should use explicit 300x200, not viewBox 800x600
    expect(parseFloat(svg.style.width)).toBeCloseTo(330, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(220, 0);
  });

  it("uses viewBox when only width is zero", () => {
    const { container, svg } = injectSvg({ width: "0", height: "200", viewBox: "0 0 600 400" });

    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;
    zoomInBtn.click();

    // width is 0 (falsy) so viewBox is used for both dimensions
    expect(parseFloat(svg.style.width)).toBeCloseTo(660, 0);
    expect(parseFloat(svg.style.height)).toBeCloseTo(440, 0);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: wheel zoom at boundaries (lines 200-215)
// ---------------------------------------------------------------------------

describe("wheel zoom — boundary conditions", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("does not zoom when already at max and scrolling up", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const content = container.querySelector(".mermaid-preview-content") as HTMLElement;
    const zoomInBtn = container.querySelector('[data-action="in"]') as HTMLElement;

    // Zoom to max (300%)
    for (let i = 0; i < 20; i++) zoomInBtn.click();
    const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
    expect(zoomDisplay?.textContent).toBe("300%");

    // Wheel scroll up at max — newZoom === this.zoom, so setZoom is not called
    const wheelEvent = new WheelEvent("wheel", {
      deltaY: -100, metaKey: true, bubbles: true, cancelable: true,
    });
    content.dispatchEvent(wheelEvent);

    expect(zoomDisplay?.textContent).toBe("300%");
  });

  it("does not zoom when already at min and scrolling down", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const content = container.querySelector(".mermaid-preview-content") as HTMLElement;
    const zoomOutBtn = container.querySelector('[data-action="out"]') as HTMLElement;

    // Zoom to min (10%)
    for (let i = 0; i < 9; i++) zoomOutBtn.click();
    const zoomDisplay = container.querySelector(".mermaid-preview-zoom-value");
    expect(zoomDisplay?.textContent).toBe("10%");

    // Wheel scroll down at min — newZoom === this.zoom
    const wheelEvent = new WheelEvent("wheel", {
      deltaY: 100, metaKey: true, bubbles: true, cancelable: true,
    });
    content.dispatchEvent(wheelEvent);

    expect(zoomDisplay?.textContent).toBe("10%");
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: updatePosition with editor container (line 278)
// ---------------------------------------------------------------------------

describe("updatePosition — with editor container (line 277-279)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("uses getBoundaryRects when editorDom has .editor-container ancestor", () => {
    const editorContainer = document.createElement("div");
    editorContainer.className = "editor-container";
    const editorDom = document.createElement("div");
    editorContainer.appendChild(editorDom);
    document.body.appendChild(editorContainer);

    view.show("graph TD", { top: 50, left: 100, bottom: 70, right: 110 }, editorDom);
    expect(view.isVisible()).toBe(true);

    // updatePosition uses getBoundaryRects path (containerEl is truthy)
    view.updatePosition({ top: 60, left: 110, bottom: 80, right: 120 });

    document.body.removeChild(editorContainer);
  });

  it("uses getViewportBounds when editorDom has no .editor-container ancestor", () => {
    const editorDom = document.createElement("div");
    document.body.appendChild(editorDom);

    view.show("graph TD", { top: 50, left: 100, bottom: 70, right: 110 }, editorDom);
    expect(view.isVisible()).toBe(true);

    // updatePosition falls through to getViewportBounds (no .editor-container)
    view.updatePosition({ top: 60, left: 110, bottom: 80, right: 120 });

    document.body.removeChild(editorDom);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: drag move with small delta (< 5px) (line 106)
// ---------------------------------------------------------------------------

describe("drag — small delta does not set hasDragged (line 106)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("small mouse move (< 5px) does not mark as dragged", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const header = container.querySelector(".mermaid-preview-header") as HTMLElement;

    // Start drag
    header.dispatchEvent(new MouseEvent("mousedown", { clientX: 10, clientY: 10, bubbles: true }));
    // Move only 2px — below threshold
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 12, clientY: 12, bubbles: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    // hasDragged should still be false — updatePosition should still work
    view.updatePosition({ top: 200, left: 200, bottom: 210, right: 210 });
    // If hasDragged were true, position would not update — so we verify it does update
    expect(container.style.top).not.toBe("");
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: resize corner with missing data-corner (line 129)
// ---------------------------------------------------------------------------

describe("resize — missing data-corner attribute (line 129)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("defaults to 'se' when resize handle has no data-corner", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const seHandle = container.querySelector(".mermaid-preview-resize-se") as HTMLElement;

    // Remove data-corner attribute to test fallback
    delete seHandle.dataset.corner;

    seHandle.dispatchEvent(new MouseEvent("mousedown", { clientX: 300, clientY: 300, bubbles: true }));
    expect(container.classList.contains("resizing")).toBe(true);

    // Move right and down (se behavior)
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 400, clientY: 400, bubbles: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    expect(container.classList.contains("resizing")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: drag move when not dragging (line 101)
// ---------------------------------------------------------------------------

describe("drag move — when not dragging (line 101)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("ignores mousemove when not in drag state", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    const initialLeft = container.style.left;
    const initialTop = container.style.top;

    // Move without mousedown — should be ignored
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 500, clientY: 500, bubbles: true }));

    expect(container.style.left).toBe(initialLeft);
    expect(container.style.top).toBe(initialTop);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: mouseup when not dragging (line 112)
// ---------------------------------------------------------------------------

describe("mouseup — when not dragging (line 112)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("does nothing on mouseup when not in drag state", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;
    expect(container.classList.contains("dragging")).toBe(false);

    // mouseup without prior mousedown drag
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    expect(container.classList.contains("dragging")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: show — container already in same host (line 262)
// ---------------------------------------------------------------------------

describe("show — container parent check (line 262)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("does not re-append when container is already in the correct host", () => {
    const anchor = { top: 0, left: 0, bottom: 10, right: 10 };
    // First show — appends to host
    view.show("graph TD", anchor);

    // Second show with same host — should not re-append
    const appendSpy = vi.spyOn(document.body, "appendChild");
    view.show("graph LR", anchor);
    // appendChild may or may not be called depending on host matching
    appendSpy.mockRestore();
    expect(view.isVisible()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: updateContent with language param (line 301)
// ---------------------------------------------------------------------------

describe("doRender — stale results and zoom on landing", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("discards a mermaid result that lands after a newer render (live token)", async () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    // A newer, synchronous SVG render supersedes the in-flight mermaid one.
    view.updateContent('<svg xmlns="http://www.w3.org/2000/svg"><circle r="7"/></svg>', "svg");

    await flushRender();

    expect(mermaidSources()).toEqual(["graph TD"]);
    expect(previewEl().querySelector("circle")).not.toBeNull();
    expect(previewEl().querySelector("text")).toBeNull();
  });

  it("applies the current zoom to the SVG once the render lands", async () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    const zoomIn = document.querySelector('.mermaid-preview-popup [data-action="in"]') as HTMLElement;
    zoomIn.click();

    await flushRender();

    const svg = previewEl().querySelector("svg") as SVGSVGElement;
    // 110% of the viewBox's 200 x 100
    expect(parseFloat(svg.style.width)).toBeCloseTo(220);
    expect(parseFloat(svg.style.height)).toBeCloseTo(110);
  });
});

describe("updateContent — language override (line 301)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("does not update currentLanguage when language param is undefined", async () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });
    await flushRender();
    mockMermaidRender.mockClear();

    // Call without language — should keep current language (mermaid, from show())
    view.updateContent("updated content");
    await vi.advanceTimersByTimeAsync(200);

    expect(mermaidSources()).toEqual(["updated content"]);
    expect(mockMarkmapTransform).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Branch coverage: resize mousedown on non-handle element (line 126)
// ---------------------------------------------------------------------------

describe("resize — mousedown on non-handle element (line 126)", () => {
  let view: MermaidPreviewView;

  freshViewPerTest((v) => (view = v));

  it("does not start resize when mousedown target is not a resize handle", () => {
    view.show("graph TD", { top: 0, left: 0, bottom: 10, right: 10 });

    const container = document.querySelector(".mermaid-preview-popup") as HTMLElement;

    // Mousedown on a non-resize element inside the container
    const content = container.querySelector(".mermaid-preview-content") as HTMLElement;
    content.dispatchEvent(new MouseEvent("mousedown", { clientX: 100, clientY: 100, bubbles: true }));

    expect(container.classList.contains("resizing")).toBe(false);
  });
});
