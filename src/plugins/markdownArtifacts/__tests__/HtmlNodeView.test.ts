import { bindHostSettings } from "@/plugins/shared/hostSettings";
import { bindHostEditorActions } from "@/plugins/shared/hostEditorActions";
import { bindHostDocument } from "@/plugins/shared/hostDocument";
/**
 * HtmlNodeView Tests
 *
 * Tests for the HTML node view (both inline and block variants) including:
 * - Constructor creates correct DOM structure
 * - Rendering modes (hidden, sanitized, sanitizedWithStyles)
 * - Update method handles attribute changes
 * - Destroy cleanup (store subscription)
 * - Double-click switches to source mode
 * - ignoreMutation always returns true
 * - Edge cases (empty value, missing attrs)
 */

import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Node as PMNode } from "@tiptap/pm/model";

// Mock dependencies before imports
const mockSanitizeHtmlPreview = vi.fn((html: string) => `sanitized:${html}`);
const mockToggleSourceModeWithCheckpoint = vi.fn();
const mockSetCursorInfo = vi.fn();
let mockHtmlRenderingMode = "sanitized";
let mockAllowlistLevel = "strict";
let mockCustomTags = "";
let storeSubscriber: (() => void) | null = null;
const mockUnsubscribe = vi.fn();

/** Build a subscriber payload, defaulting allow-list fields to the mock values. */
/**
 * Apply a settings change and notify, the way the seam works: the listener
 * carries no payload, so the plugin re-reads `hostSettings.htmlRendering()`.
 */
function changeSettings(mode: string, overrides: { htmlAllowlistLevel?: string } = {}) {
  mockHtmlRenderingMode = mode;
  if (overrides.htmlAllowlistLevel !== undefined) mockAllowlistLevel = overrides.htmlAllowlistLevel;
  storeSubscriber?.();
}

// Settings and cursor sync arrive through the plugins' host seams now
// (ADR-015). Binding them is what the app does at its composition root.
bindHostSettings({
  htmlRendering: () => ({
    mode: mockHtmlRenderingMode as "hidden" | "sanitized" | "sanitizedWithStyles",
    allowlistLevel: mockAllowlistLevel as never,
    customTags: mockCustomTags,
  }),
  onChange: (cb) => {
    storeSubscriber = cb;
    return mockUnsubscribe;
  },
});
bindHostDocument({ currentWindowLabel: () => "main", reportCursorInfo: (_label, info) => mockSetCursorInfo("tab-1", info) });
bindHostEditorActions({ toggleSourceMode: mockToggleSourceModeWithCheckpoint });

vi.mock("@/utils/sanitize", () => ({
  sanitizeHtmlPreview: (...args: unknown[]) => mockSanitizeHtmlPreview(...args),
}));

// Relative media sources resolve to an asset URL; schemes and absolute paths
// pass through verbatim — a stand-in for the shared resolver, not the app's.
const mockResolveImageSrc = vi.fn(async (src: string, _documentPath?: () => string | null) =>
  /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(src) ? src : `asset://localhost/${src}`,
);
const mockSnapshotActiveFilePath = vi.fn(() => () => "/docs/notes.md");

vi.mock("@/plugins/shared/resolveMediaPath", () => ({
  resolveImageSrc: (src: string, documentPath?: () => string | null) =>
    mockResolveImageSrc(src, documentPath),
  snapshotActiveFilePath: () => mockSnapshotActiveFilePath(),
}));

import { createHtmlInlineNodeView, createHtmlBlockNodeView } from "../HtmlNodeView";
import i18n from "@/i18n";
import type { NodeView } from "@tiptap/pm/view";

// --- Helpers ---

function createMockNode(attrs: Record<string, unknown> = {}, typeName = "html_inline"): PMNode {
  return {
    type: { name: typeName },
    attrs: {
      value: attrs.value ?? "<b>hello</b>",
      sourceLine: attrs.sourceLine ?? null,
      ...attrs,
    },
  } as unknown as PMNode;
}

describe("HtmlNodeView (inline)", () => {
  let nodeView: NodeView;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.textContent = "";
    mockHtmlRenderingMode = "sanitized";
    storeSubscriber = null;
  });

  afterEach(() => {
    nodeView?.destroy?.();
  });

  function createInlineView(attrs: Record<string, unknown> = {}) {
    const node = createMockNode(attrs, "html_inline");
    nodeView = createHtmlInlineNodeView(node);
    document.body.appendChild(nodeView.dom);
    return nodeView;
  }

  describe("DOM Structure", () => {
    it("creates a span element for inline variant", () => {
      createInlineView();
      expect(nodeView.dom.tagName).toBe("SPAN");
    });

    it("sets data-type attribute", () => {
      createInlineView();
      expect(nodeView.dom.getAttribute("data-type")).toBe("html");
    });

    it("sets contenteditable to false", () => {
      createInlineView();
      expect(nodeView.dom.getAttribute("contenteditable")).toBe("false");
    });

    it("sets correct className for inline", () => {
      createInlineView();
      expect(nodeView.dom.className).toBe("html-preview-inline");
    });

    it("sets data-value attribute", () => {
      createInlineView({ value: "<em>test</em>" });
      expect(nodeView.dom.getAttribute("data-value")).toBe("<em>test</em>");
    });
  });

  describe("Rendering modes", () => {
    it("renders sanitized HTML in sanitized mode", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView({ value: "<b>bold</b>" });
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith("<b>bold</b>", {
        allowStyles: false,
        context: "inline",
        allowlistLevel: "strict",
        customTags: [],
      });
    });

    it("renders with styles in sanitizedWithStyles mode", () => {
      mockHtmlRenderingMode = "sanitizedWithStyles";
      createInlineView({ value: "<span>red</span>" });
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith(
        "<span>red</span>",
        { allowStyles: true, context: "inline", allowlistLevel: "strict", customTags: [] },
      );
    });

    it("renders a visible placeholder in hidden mode without injecting raw HTML", () => {
      mockHtmlRenderingMode = "hidden";
      createInlineView({ value: "<b>hidden</b>" });
      expect(nodeView.dom.style.display).not.toBe("none");
      const placeholder = nodeView.dom.querySelector(".html-hidden-placeholder");
      expect(placeholder).not.toBeNull();
      expect(placeholder?.textContent).toBe(i18n.t("editor:htmlHiddenPlaceholder"));
      expect(nodeView.dom.innerHTML).not.toContain("<b>hidden</b>");
      expect(mockSanitizeHtmlPreview).not.toHaveBeenCalled();
    });

    it("sets data-render-mode attribute", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView();
      expect(nodeView.dom.getAttribute("data-render-mode")).toBe("sanitized");
    });

    it("sets data-allow-styles attribute to false in sanitized mode", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView();
      expect(nodeView.dom.getAttribute("data-allow-styles")).toBe("false");
    });

    it("sets data-allow-styles attribute to true in sanitizedWithStyles mode", () => {
      mockHtmlRenderingMode = "sanitizedWithStyles";
      createInlineView();
      expect(nodeView.dom.getAttribute("data-allow-styles")).toBe("true");
    });
  });

  describe("allow-list settings", () => {
    afterEach(() => {
      mockAllowlistLevel = "strict";
      mockCustomTags = "";
    });

    it("passes the extended level and parsed custom tags to the sanitizer", () => {
      mockHtmlRenderingMode = "sanitized";
      mockAllowlistLevel = "extended";
      mockCustomTags = "kbd, samp,, kbd";
      createInlineView({ value: "<kbd>x</kbd>" });
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith("<kbd>x</kbd>", {
        allowStyles: false,
        context: "inline",
        allowlistLevel: "extended",
        customTags: ["kbd", "samp"],
      });
    });

    it("re-renders when the allow-list level changes via store", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView({ value: "<b>x</b>" });
      vi.clearAllMocks();

      changeSettings("sanitized", { htmlAllowlistLevel: "extended" });
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith(
        "<b>x</b>",
        expect.objectContaining({ allowlistLevel: "extended" }),
      );
    });
  });

  describe("Settings subscription", () => {
    it("re-renders when rendering mode changes via store", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView({ value: "<b>test</b>" });
      vi.clearAllMocks();

      changeSettings("hidden");
      expect(nodeView.dom.style.display).not.toBe("none");
      expect(nodeView.dom.querySelector(".html-hidden-placeholder")).not.toBeNull();
    });

    it("does not re-render when mode stays the same", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView({ value: "<b>test</b>" });
      vi.clearAllMocks();

      changeSettings("sanitized");
      expect(mockSanitizeHtmlPreview).not.toHaveBeenCalled();
    });

    it("switches from hidden to visible when mode changes", () => {
      mockHtmlRenderingMode = "hidden";
      createInlineView({ value: "<b>test</b>" });
      expect(nodeView.dom.style.display).not.toBe("none");
      expect(nodeView.dom.querySelector(".html-hidden-placeholder")).not.toBeNull();

      changeSettings("sanitized");
      expect(nodeView.dom.style.display).toBe("inline");
      expect(nodeView.dom.querySelector(".html-hidden-placeholder")).toBeNull();
    });

    it("replaces rendered content with the placeholder when switching to hidden", () => {
      mockHtmlRenderingMode = "sanitized";
      createInlineView({ value: "<b>test</b>" });
      expect(nodeView.dom.textContent).toBe("sanitized:test");

      changeSettings("hidden");
      expect(nodeView.dom.querySelector(".html-hidden-placeholder")).not.toBeNull();
      expect(nodeView.dom.textContent).not.toContain("sanitized:");
      expect(nodeView.dom.textContent).not.toContain("<b>test</b>");
    });
  });

  describe("update()", () => {
    it("returns true for html_inline node type", () => {
      createInlineView();
      const result = nodeView.update!(createMockNode({ value: "new" }, "html_inline"));
      expect(result).toBe(true);
    });

    it("returns false for different node type", () => {
      createInlineView();
      const wrongNode = { type: { name: "paragraph" }, attrs: {} } as unknown as PMNode;
      expect(nodeView.update!(wrongNode)).toBe(false);
    });

    it("re-renders when value changes", () => {
      createInlineView({ value: "<b>old</b>" });
      vi.clearAllMocks();

      nodeView.update!(createMockNode({ value: "<em>new</em>" }, "html_inline"));
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith("<em>new</em>", expect.any(Object));
    });

    it("does not re-render when value stays the same", () => {
      createInlineView({ value: "<b>same</b>" });
      vi.clearAllMocks();

      nodeView.update!(createMockNode({ value: "<b>same</b>" }, "html_inline"));
      expect(mockSanitizeHtmlPreview).not.toHaveBeenCalled();
    });

    it("handles empty value", () => {
      createInlineView({ value: "<b>test</b>" });
      nodeView.update!(createMockNode({ value: "" }, "html_inline"));
      expect(nodeView.dom.getAttribute("data-value")).toBe("");
    });

    it("handles undefined value", () => {
      createInlineView();
      nodeView.update!(createMockNode({ value: undefined }, "html_inline"));
      expect(nodeView.dom.getAttribute("data-value")).toBe("");
    });
  });

  describe("destroy()", () => {
    it("removes dblclick listener", () => {
      createInlineView();
      const spy = vi.spyOn(nodeView.dom, "removeEventListener");
      nodeView.destroy!();
      expect(spy).toHaveBeenCalledWith("dblclick", expect.any(Function));
    });

    it("unsubscribes from settings store", () => {
      createInlineView();
      nodeView.destroy!();
      expect(mockUnsubscribe).toHaveBeenCalled();
    });
  });

  describe("ignoreMutation()", () => {
    it("always returns true", () => {
      createInlineView();
      expect(nodeView.ignoreMutation!()).toBe(true);
    });
  });

  describe("Double-click to source mode", () => {
    it("toggles source mode on double-click", () => {
      createInlineView();
      nodeView.dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(mockToggleSourceModeWithCheckpoint).toHaveBeenCalledOnce();
    });

    it("sets cursor info when sourceLine is available", () => {
      createInlineView({ sourceLine: 42 });
      nodeView.dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      // Per ADR-009: setCursorInfo signature is (tabId, info).
      expect(mockSetCursorInfo).toHaveBeenCalledWith(
        "tab-1",
        expect.objectContaining({ sourceLine: 42 }),
      );
    });

    it("double-clicking the hidden placeholder also opens source mode", () => {
      mockHtmlRenderingMode = "hidden";
      createInlineView({ value: "<b>hidden</b>" });
      const placeholder = nodeView.dom.querySelector(".html-hidden-placeholder");
      expect(placeholder).not.toBeNull();
      placeholder!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(mockToggleSourceModeWithCheckpoint).toHaveBeenCalledOnce();
    });

    it("does not set cursor info when sourceLine is null", () => {
      createInlineView({ sourceLine: null });
      nodeView.dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(mockSetCursorInfo).not.toHaveBeenCalled();
    });
  });
});

describe("HtmlNodeView (block)", () => {
  let nodeView: NodeView;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.textContent = "";
    mockHtmlRenderingMode = "sanitized";
    storeSubscriber = null;
  });

  afterEach(() => {
    nodeView?.destroy?.();
  });

  function createBlockView(attrs: Record<string, unknown> = {}) {
    const node = createMockNode(attrs, "html_block");
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);
    return nodeView;
  }

  describe("DOM Structure", () => {
    it("creates a div element for block variant", () => {
      createBlockView();
      expect(nodeView.dom.tagName).toBe("DIV");
    });

    it("sets data-type to html-block", () => {
      createBlockView();
      expect(nodeView.dom.getAttribute("data-type")).toBe("html-block");
    });

    it("sets correct className for block", () => {
      createBlockView();
      expect(nodeView.dom.className).toBe("html-preview-block");
    });
  });

  describe("Rendering", () => {
    it("passes block context to sanitizer", () => {
      mockHtmlRenderingMode = "sanitized";
      createBlockView({ value: "<div>block</div>" });
      expect(mockSanitizeHtmlPreview).toHaveBeenCalledWith("<div>block</div>", {
        allowStyles: false,
        context: "block",
        allowlistLevel: "strict",
        customTags: [],
      });
    });

    it("sets display to block when visible", () => {
      mockHtmlRenderingMode = "sanitized";
      createBlockView();
      expect(nodeView.dom.style.display).toBe("block");
    });

    it("renders a visible placeholder in hidden mode", () => {
      mockHtmlRenderingMode = "hidden";
      createBlockView({ value: "<div>block</div>" });
      expect(nodeView.dom.style.display).toBe("block");
      const placeholder = nodeView.dom.querySelector(".html-hidden-placeholder");
      expect(placeholder).not.toBeNull();
      expect(placeholder?.textContent).toBe(i18n.t("editor:htmlHiddenPlaceholder"));
      expect(nodeView.dom.innerHTML).not.toContain("<div>block</div>");
    });
  });

  describe("update()", () => {
    it("returns true for html_block node type", () => {
      createBlockView();
      const result = nodeView.update!(createMockNode({ value: "new" }, "html_block"));
      expect(result).toBe(true);
    });

    it("returns false for html_inline node type", () => {
      createBlockView();
      const wrongNode = createMockNode({}, "html_inline");
      expect(nodeView.update!(wrongNode)).toBe(false);
    });
  });
});

describe("HtmlNodeView — embedded media resolution", () => {
  let nodeView: NodeView;

  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.textContent = "";
    mockHtmlRenderingMode = "sanitized";
    storeSubscriber = null;
    mockSanitizeHtmlPreview.mockImplementation((html: string) => html);
  });

  afterEach(() => {
    nodeView?.destroy?.();
    mockSanitizeHtmlPreview.mockImplementation((html: string) => `sanitized:${html}`);
  });

  it("resolves a relative img[src] to an asset URL", async () => {
    const node = createMockNode({ value: '<img src="photo.png" alt="">' }, "html_block");
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    const img = nodeView.dom.querySelector("img");
    expect(img?.getAttribute("src")).toBe("asset://localhost/photo.png");
    expect(mockSnapshotActiveFilePath).toHaveBeenCalledTimes(1);
    expect(mockResolveImageSrc).toHaveBeenCalledWith("photo.png", expect.any(Function));
  });

  it("resolves a relative source[src] to an asset URL", async () => {
    const node = createMockNode({ value: '<video><source src="clip.mp4"></video>' }, "html_block");
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    const source = nodeView.dom.querySelector("source");
    expect(source?.getAttribute("src")).toBe("asset://localhost/clip.mp4");
  });

  it("resolves every candidate in an img[srcset] and keeps descriptors", async () => {
    const node = createMockNode(
      { value: '<img src="a.png" srcset="a.png 1x, b.png 2x">' },
      "html_block",
    );
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    const img = nodeView.dom.querySelector("img");
    expect(img?.getAttribute("srcset")).toBe(
      "asset://localhost/a.png 1x, asset://localhost/b.png 2x",
    );
  });

  it("leaves external and data URLs verbatim", async () => {
    const node = createMockNode(
      {
        value:
          '<img src="https://example.com/a.png"><img src="data:image/png;base64,AAAA">',
      },
      "html_block",
    );
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    const imgs = nodeView.dom.querySelectorAll("img");
    expect(imgs[0]?.getAttribute("src")).toBe("https://example.com/a.png");
    expect(imgs[1]?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
  });

  it("does not resolve embedded media while hidden", async () => {
    mockHtmlRenderingMode = "hidden";
    const node = createMockNode({ value: '<img src="secret.png" alt="">' }, "html_block");
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    expect(mockResolveImageSrc).not.toHaveBeenCalled();
    expect(nodeView.dom.querySelector("img")).toBeNull();
    expect(nodeView.dom.querySelector(".html-hidden-placeholder")).not.toBeNull();
  });

  it("leaves the document value untouched", async () => {
    const value = '<figure><img src="photo.png" alt=""></figure>';
    const node = createMockNode({ value }, "html_block");
    nodeView = createHtmlBlockNodeView(node);
    document.body.appendChild(nodeView.dom);

    await flush();

    expect(nodeView.dom.getAttribute("data-value")).toBe(value);
  });
});
