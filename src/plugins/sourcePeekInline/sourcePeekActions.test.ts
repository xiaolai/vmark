/**
 * Tests for sourcePeekActions — canUseSourcePeek, getMarkdownOptions,
 * openSourcePeekInline, commitSourcePeek, revertAndCloseSourcePeek.
 *
 * The real peek editor module runs: closing the peek is asserted by the
 * mounted CodeMirror editor actually being torn down (jsdom needed for it).
 */

const mockOpen = vi.fn();
const mockClose = vi.fn();

// Mutable state that getState returns a reference to
const mockStoreState: Record<string, unknown> = {
  isOpen: false,
  markdown: "",
  originalMarkdown: null,
  range: null,
  hasUnsavedChanges: false,
  livePreview: false,
  blockTypeName: null,
  open: mockOpen,
  close: mockClose,
};

// Settings, document context and the peek state all arrive through seams now.
const mockCheckpoint = vi.fn();
vi.mock("@/plugins/shared/hostSettings", () => ({
  hostSettings: {
    preserveLineBreaks: () => true,
    hardBreakStyleOnSave: () => "preserve",
  },
}));

vi.mock("@/plugins/shared/hostDocument", () => ({
  hostDocument: {
    activeContent: () => "# Hello\n\nWorld",
    activeHardBreakStyle: () => "unknown",
    checkpoint: (...a: unknown[]) => mockCheckpoint(...a),
  },
}));

const mockPeekStore = { getState: vi.fn(() => mockStoreState) } as never;

import { bindSourcePeekStore } from "./peekStore";
import * as codec from "@/services/editor/sourcePeek";
import { bindSourcePeekCodec } from "@/plugins/shared/sourcePeekCodec";
bindSourcePeekStore(mockPeekStore);
bindSourcePeekCodec(codec);

vi.mock("@/services/editor/sourcePeek", () => ({
  applySourcePeekMarkdown: vi.fn(),
  serializeSourcePeekRange: vi.fn(() => "# Hello"),
  getExpandedSourcePeekRange: vi.fn(() => ({ from: 0, to: 10 })),
}));

vi.mock("@/utils/linebreaks", () => ({
  resolveHardBreakStyle: vi.fn(() => "twoSpaces"),
}));

import { describe, expect, it, vi, beforeEach } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  canUseSourcePeek,
  getMarkdownOptions,
  EDITING_STATE_CHANGED,
  openSourcePeekInline,
  commitSourcePeek,
  revertAndCloseSourcePeek,
} from "./sourcePeekActions";
import { createCodeMirrorEditor } from "./sourcePeekEditor";
import { applySourcePeekMarkdown, getExpandedSourcePeekRange } from "@/services/editor/sourcePeek";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Mount a real peek editor and wait until CodeMirror is live inside it. */
async function openPeekEditor(): Promise<HTMLElement> {
  const noop = () => undefined;
  const container = createCodeMirrorEditor("# Hello", noop, noop, noop);
  document.body.appendChild(container);
  await vi.waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull(), {
    timeout: 5000,
  });
  return container;
}

/** Whether the peek's CodeMirror editor is still mounted in its container. */
const peekEditorMounted = (container: HTMLElement) => container.querySelector(".cm-editor") !== null;

const testSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      content: "text*",
      group: "block",
    },
    text: { group: "inline" },
  },
});

function createMockView(text = "Hello world"): EditorView {
  const doc = testSchema.node("doc", null, [
    testSchema.node("paragraph", null, text ? [testSchema.text(text)] : []),
  ]);
  const state = EditorState.create({ doc, schema: testSchema });

  return {
    state,
    dispatch: vi.fn(),
    focus: vi.fn(),
  } as unknown as EditorView;
}

function resetMockStoreState() {
  mockStoreState.isOpen = false;
  mockStoreState.markdown = "";
  mockStoreState.originalMarkdown = null;
  mockStoreState.range = null;
  mockStoreState.hasUnsavedChanges = false;
  mockStoreState.livePreview = false;
  mockStoreState.blockTypeName = null;
  mockStoreState.open = mockOpen;
  mockStoreState.close = mockClose;
}

// ---------------------------------------------------------------------------
// EDITING_STATE_CHANGED
// ---------------------------------------------------------------------------

describe("EDITING_STATE_CHANGED", () => {
  it("is a string constant", () => {
    expect(typeof EDITING_STATE_CHANGED).toBe("string");
    expect(EDITING_STATE_CHANGED).toBe("sourcePeekEditingChanged");
  });
});

// ---------------------------------------------------------------------------
// canUseSourcePeek
// ---------------------------------------------------------------------------

describe("canUseSourcePeek", () => {
  it.each([
    ["paragraph", true],
    ["heading", true],
    ["blockquote", true],
    ["bulletList", true],
    ["orderedList", true],
    ["table", true],
    ["taskList", true],
  ])("returns %s for %s", (type, expected) => {
    expect(canUseSourcePeek(type)).toBe(expected);
  });

  it.each([
    "codeBlock",
    "code_block",
    "block_image",
    "frontmatter",
    "html_block",
    "horizontalRule",
  ])("returns false for excluded type %s", (type) => {
    expect(canUseSourcePeek(type)).toBe(false);
  });

  it("returns true for unknown types (not in exclusion set)", () => {
    expect(canUseSourcePeek("someNewBlock")).toBe(true);
  });

  it("returns true for empty string", () => {
    expect(canUseSourcePeek("")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// getMarkdownOptions
// ---------------------------------------------------------------------------

describe("getMarkdownOptions", () => {
  it("returns an object with preserveLineBreaks and hardBreakStyle", () => {
    const options = getMarkdownOptions();
    expect(options).toHaveProperty("preserveLineBreaks");
    expect(options).toHaveProperty("hardBreakStyle");
  });

  it("returns preserveLineBreaks from settings", () => {
    const options = getMarkdownOptions();
    expect(options.preserveLineBreaks).toBe(true);
  });

  it("returns resolved hardBreakStyle", () => {
    const options = getMarkdownOptions();
    expect(options.hardBreakStyle).toBe("twoSpaces");
  });
});

// ---------------------------------------------------------------------------
// openSourcePeekInline
// ---------------------------------------------------------------------------

describe("openSourcePeekInline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockStoreState();
  });

  it("returns true when block is eligible", () => {
    const view = createMockView("Hello");
    const result = openSourcePeekInline(view);
    expect(result).toBe(true);
  });

  it("dispatches a transaction with EDITING_STATE_CHANGED meta", () => {
    const view = createMockView("Hello");
    openSourcePeekInline(view);
    expect(view.dispatch).toHaveBeenCalled();
  });

  it("calls store.open with markdown, range, and blockTypeName", () => {
    const view = createMockView("Hello");
    openSourcePeekInline(view);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        markdown: expect.any(String),
        range: expect.objectContaining({ from: expect.any(Number), to: expect.any(Number) }),
      })
    );
  });

  it("uses 'unknown' when nodeAt returns null (line 80 null coalesce)", () => {
    const view = createMockView("Hello");
    // Patch doc.nodeAt to return null for this test
    const originalNodeAt = view.state.doc.nodeAt;
    view.state.doc.nodeAt = () => null;

    const result = openSourcePeekInline(view);
    expect(result).toBe(true);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({ blockTypeName: "unknown" })
    );

    view.state.doc.nodeAt = originalNodeAt;
  });

  it("asks for a checkpoint unconditionally and lets the host decide", () => {
    // The "no active tab, so skip the checkpoint" branch moved to the host
    // binding, which is where the tab lives. From here the plugin always
    // asks; what it must not do is make opening depend on the answer.
    const view = createMockView("Hello");
    expect(openSourcePeekInline(view)).toBe(true);
    expect(mockCheckpoint).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ mode: "wysiwyg" })
    );
    expect(mockOpen).toHaveBeenCalled();
  });

  it("returns false for excluded block types (e.g. codeBlock)", () => {
    // Create a schema with codeBlock
    const codeSchema = new Schema({
      nodes: {
        doc: { content: "block+" },
        codeBlock: {
          content: "text*",
          group: "block",
          code: true,
        },
        text: { group: "inline" },
      },
    });
    const doc = codeSchema.node("doc", null, [
      codeSchema.node("codeBlock", null, [codeSchema.text("code")]),
    ]);
    const state = EditorState.create({ doc, schema: codeSchema });

    // Mock getExpandedSourcePeekRange to return a range pointing to codeBlock
    vi.mocked(getExpandedSourcePeekRange).mockReturnValueOnce({ from: 0, to: 5 });

    const view = {
      state,
      dispatch: vi.fn(),
      focus: vi.fn(),
    } as unknown as EditorView;

    const result = openSourcePeekInline(view);
    expect(result).toBe(false);
    expect(mockOpen).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// commitSourcePeek
// ---------------------------------------------------------------------------

describe("commitSourcePeek", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockStoreState();
  });

  it("returns early if range is null", () => {
    const view = createMockView("Hello");
    // Store has range: null by default
    commitSourcePeek(view);
    // Should not dispatch or focus
    expect(view.dispatch).not.toHaveBeenCalled();
    expect(view.focus).not.toHaveBeenCalled();
  });

  it("tears down the peek editor on commit when range exists", async () => {
    const peek = await openPeekEditor();
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "changed";
    mockStoreState.originalMarkdown = "original";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(peekEditorMounted(peek)).toBe(false);
  });

  it("calls view.focus after commit when range exists", () => {
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "same";
    mockStoreState.originalMarkdown = "same";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(view.focus).toHaveBeenCalled();
  });

  it("calls store.close on commit", () => {
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "same";
    mockStoreState.originalMarkdown = "same";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(mockClose).toHaveBeenCalled();
  });

  it("dispatches transaction with EDITING_STATE_CHANGED after commit", () => {
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "same";
    mockStoreState.originalMarkdown = "same";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(view.dispatch).toHaveBeenCalled();
  });

  it("replaces with empty paragraph when markdown is empty/whitespace", async () => {
    const peek = await openPeekEditor();
    // "Hello world" doc: <doc><paragraph>"Hello world"</paragraph></doc>
    // paragraph spans positions 0 to 13 (0=before paragraph, 1=start text, 12=end text, 13=after paragraph)
    const view = createMockView("Hello world");
    mockStoreState.range = { from: 0, to: view.state.doc.content.size };
    mockStoreState.markdown = "   ";
    mockStoreState.originalMarkdown = "# Hello";

    commitSourcePeek(view);
    // Should dispatch, close, cleanup, and focus
    expect(view.dispatch).toHaveBeenCalled();
    expect(mockClose).toHaveBeenCalled();
    expect(peekEditorMounted(peek)).toBe(false);
    expect(view.focus).toHaveBeenCalled();
  });

  it("skips empty paragraph replacement when schema has no paragraph type (line 128)", async () => {
    const peek = await openPeekEditor();
    // Create a schema without a "paragraph" node
    const noParagraphSchema = new Schema({
      nodes: {
        doc: { content: "text*" },
        text: { group: "inline" },
      },
    });
    const doc = noParagraphSchema.node("doc", null, [noParagraphSchema.text("Hello")]);
    const state = EditorState.create({ doc, schema: noParagraphSchema });
    const view = {
      state,
      dispatch: vi.fn(),
      focus: vi.fn(),
    } as unknown as EditorView;

    mockStoreState.range = { from: 0, to: 5 };
    mockStoreState.markdown = "   "; // whitespace-only → empty path
    mockStoreState.originalMarkdown = "# Hello";

    commitSourcePeek(view);
    // Should still close and cleanup even without paragraph type
    expect(mockClose).toHaveBeenCalled();
    expect(peekEditorMounted(peek)).toBe(false);
    expect(view.focus).toHaveBeenCalled();
  });

  it("applies changes when markdown differs from original", () => {
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "# Changed";
    mockStoreState.originalMarkdown = "# Original";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(applySourcePeekMarkdown).toHaveBeenCalled();
  });

  it("skips apply when markdown matches original", () => {
    mockStoreState.range = { from: 0, to: 10 };
    mockStoreState.markdown = "# Same";
    mockStoreState.originalMarkdown = "# Same";

    const view = createMockView("Hello");
    commitSourcePeek(view);
    expect(applySourcePeekMarkdown).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// revertAndCloseSourcePeek
// ---------------------------------------------------------------------------

describe("revertAndCloseSourcePeek", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockStoreState();
  });

  it("calls store.close", () => {
    const view = createMockView("Hello");
    revertAndCloseSourcePeek(view);
    expect(mockClose).toHaveBeenCalled();
  });

  it("tears down the peek editor", async () => {
    const peek = await openPeekEditor();
    const view = createMockView("Hello");
    revertAndCloseSourcePeek(view);
    expect(peekEditorMounted(peek)).toBe(false);
  });

  it("dispatches transaction with EDITING_STATE_CHANGED meta", () => {
    const view = createMockView("Hello");
    revertAndCloseSourcePeek(view);
    expect(view.dispatch).toHaveBeenCalled();
  });

  it("calls view.focus", () => {
    const view = createMockView("Hello");
    revertAndCloseSourcePeek(view);
    expect(view.focus).toHaveBeenCalled();
  });
});
