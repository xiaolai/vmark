import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState as CmState } from "@codemirror/state";
import { EditorView as CmView } from "@codemirror/view";
import { Schema } from "@tiptap/pm/model";
import { EditorState as PmState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { EditorView as PmView } from "@tiptap/pm/view";
import type { Editor as TiptapEditor } from "@tiptap/core";
import { DEFAULT_SHORTCUTS } from "@/stores/settingsStore/shortcutDefinitions";
import { canonicalizeChordString } from "@/utils/keybinding/canonicalChord";
import { KEYBINDINGS } from "@/services/keybinding/keybindingDefinitions";
import { _resetCommandBus, getCommand } from "@/services/commands/CommandBus";
import { registerViewCommands } from "@/services/commands/viewCommands";
import { useEditorStore } from "@/stores/editorStore";
import { useUIStore } from "@/stores/uiStore";
import { useTabStore } from "@/stores/tabStore";
import { consumeSourcePendingNav } from "@/components/Editor/sourcePendingNav";
import { chooseEditorRestore, forgetShownEditorSurface } from "@/services/editor/restoreChoice";
import { clearEditorScrollOffsets, setEditorScrollOffset } from "@/services/editor/scrollPosition";
import {
  clampLine,
  parseGoToLineInput,
} from "./goToLineParse";
import { findBlockForSourceLine, jumpSourceToLine, jumpWysiwygToLine } from "./goToLineJump";
import {
  clearPendingGoToLine,
  consumePendingGoToLine,
  setPendingGoToLine,
} from "./goToLinePending";
import {
  closeGoToLine,
  confirmGoToLineInSource,
  getGoToLineSession,
  openGoToLine,
  resetGoToLineForTests,
  submitGoToLine,
} from "./goToLineSession";
import { bindSplitPreviewEditor } from "./splitPreviewEditor";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: {
      content: "text*",
      group: "block",
      attrs: { sourceLine: { default: null } },
      toDOM: () => ["p", 0],
      parseDOM: [{ tag: "p" }],
    },
    quote: {
      content: "block+",
      group: "block",
      attrs: { sourceLine: { default: null } },
      toDOM: () => ["blockquote", 0],
      parseDOM: [{ tag: "blockquote" }],
    },
    atom: {
      group: "block",
      atom: true,
      selectable: false,
      attrs: { sourceLine: { default: null } },
      toDOM: () => ["hr"],
    },
  },
});

function cmView(doc: string, readOnly = false): CmView {
  const view = new CmView({
    state: CmState.create({
      doc,
      extensions: readOnly ? [CmState.readOnly.of(true)] : [],
    }),
    parent: document.body,
  });
  // jsdom has no layout, so a connected editor reports an empty box.
  view.dom.getBoundingClientRect = () =>
    ({
      width: 200,
      height: 80,
      top: 0,
      left: 0,
      right: 200,
      bottom: 80,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
    }) as DOMRect;
  return view;
}

/** jsdom's document.hasFocus() is not a reliable stand-in for editor focus. */
function setSourceFocus(view: CmView, focused: boolean): void {
  Object.defineProperty(view, "hasFocus", { configurable: true, get: () => focused });
}

function pmView(content: ReturnType<Schema["node"]>[]): PmView {
  const doc = schema.node("doc", null, content);
  return new PmView(document.createElement("div"), {
    state: PmState.create({ schema, doc }),
  });
}

function p(sourceLine: number | null, text: string) {
  return schema.node("paragraph", { sourceLine }, text ? [schema.text(text)] : []);
}

afterEach(() => {
  document.body.innerHTML = "";
  resetGoToLineForTests();
  clearPendingGoToLine("tab-1");
  useEditorStore.getState().clearActiveEditors();
  bindSplitPreviewEditor(null);
  useUIStore.setState({ sourceMode: false, markdownSplitView: false });
  useTabStore.setState({ tabs: {}, activeTabId: {}, untitledCounter: 0 });
  vi.restoreAllMocks();
});

describe("parseGoToLineInput", () => {
  it.each([
    ["", null],
    ["   ", null],
    ["0", null],
    ["00", null],
    ["-3", null],
    ["abc", null],
    ["601-602", null],
    ["#L903", null],
    ["file.md:903", null],
    ["９０３", null],
    ["1.5", null],
    ["+5", null],
    ["1e2", null],
    [" 903 ", 903],
    ["0903", 903],
    ["1", 1],
    ["9007199254740993", null],
  ] as const)("parses %j as %s", (raw, expected) => {
    expect(parseGoToLineInput(raw)).toBe(expected);
  });
});

describe("clampLine", () => {
  it("keeps line 1 and the last line, and clamps above the last line", () => {
    expect(clampLine(1, 10)).toBe(1);
    expect(clampLine(10, 10)).toBe(10);
    expect(clampLine(11, 10)).toBe(10);
    expect(clampLine(903, 1)).toBe(1);
  });
});

describe("jumpSourceToLine", () => {
  it("puts the caret at the start of the line and scrolls it to the center", () => {
    const view = cmView("one\ntwo\nthree");
    const spy = vi.spyOn(CmView, "scrollIntoView");
    jumpSourceToLine(view, 2);
    const from = view.state.doc.line(2).from;
    expect(view.state.selection.main.anchor).toBe(from);
    expect(view.state.selection.main.head).toBe(from);
    expect(spy).toHaveBeenCalledWith(from, { y: "center" });
    view.destroy();
  });

  it("clamps a line past the end to the last line", () => {
    const view = cmView("one\ntwo\nthree");
    const spy = vi.spyOn(CmView, "scrollIntoView");
    jumpSourceToLine(view, 99);
    const from = view.state.doc.line(3).from;
    expect(view.state.selection.main.anchor).toBe(from);
    expect(spy).toHaveBeenCalledWith(from, { y: "center" });
    view.destroy();
  });

  it("jumps in a read-only source document without changing the text", () => {
    const view = cmView("one\ntwo", true);
    jumpSourceToLine(view, 2);
    expect(view.state.selection.main.anchor).toBe(view.state.doc.line(2).from);
    expect(view.state.doc.toString()).toBe("one\ntwo");
    view.destroy();
  });
});

describe("findBlockForSourceLine / jumpWysiwygToLine", () => {
  it("selects the block with the greatest sourceLine still at or before the target", () => {
    const view = pmView([p(1, "Title"), p(3, "Body"), p(10, "Later")]);
    const pos = findBlockForSourceLine(view.state.doc, 5);
    expect(view.state.doc.nodeAt(pos!)!.textContent).toBe("Body");
    expect(jumpWysiwygToLine(view, 5)).toBe("jumped");
    expect(view.state.selection.from).toBe(pos);
    expect(view.state.selection instanceof NodeSelection).toBe(true);
    view.destroy();
  });

  it("prefers the later position when two blocks share that sourceLine", () => {
    const inner = p(4, "Inner");
    const quote = schema.node("quote", { sourceLine: 4 }, [inner]);
    const view = pmView([quote]);
    const pos = findBlockForSourceLine(view.state.doc, 4);
    expect(view.state.doc.nodeAt(pos!)!.textContent).toBe("Inner");
    expect(pos).toBeGreaterThan(0);
    view.destroy();
  });

  it("uses the first mapped block when the target is before every sourceLine", () => {
    const view = pmView([p(5, "First"), p(9, "Second")]);
    const pos = findBlockForSourceLine(view.state.doc, 2);
    expect(view.state.doc.nodeAt(pos!)!.textContent).toBe("First");
    const dispatched: boolean[] = [];
    const orig = view.dispatch.bind(view);
    view.dispatch = (tr) => {
      dispatched.push(tr.scrolledIntoView);
      orig(tr);
    };
    expect(jumpWysiwygToLine(view, 2)).toBe("jumped");
    expect(dispatched).toEqual([true]);
    view.destroy();
  });

  it("leaves the selection alone when nothing has a usable sourceLine", () => {
    const view = pmView([p(null, "Plain"), p(0, "Zero"), p(1.5 as unknown as number, "Float")]);
    const before = view.state.selection.anchor;
    expect(findBlockForSourceLine(view.state.doc, 4)).toBeNull();
    expect(jumpWysiwygToLine(view, 4)).toBe("unmapped");
    expect(view.state.selection.anchor).toBe(before);
    view.destroy();
  });

  it("falls back to a text selection when the block cannot take a node selection", () => {
    const view = pmView([schema.node("atom", { sourceLine: 2 }), p(9, "After")]);
    expect(jumpWysiwygToLine(view, 2)).toBe("jumped");
    expect(view.state.selection instanceof NodeSelection).toBe(false);
    expect(view.state.selection instanceof TextSelection).toBe(true);
    view.destroy();
  });
});

describe("pending source jump", () => {
  it("is consumed after other pending nav, centers the line, and owns the viewport", () => {
    forgetShownEditorSurface("tab-1");
    clearEditorScrollOffsets("tab-1");
    const view = cmView("one\ntwo\nthree");
    const spy = vi.spyOn(CmView, "scrollIntoView");
    setPendingGoToLine("tab-1", 2);
    chooseEditorRestore("tab-1", "wysiwyg", false);
    expect(consumeSourcePendingNav(view, "tab-1")).toBe(true);
    expect(view.state.selection.main.anchor).toBe(view.state.doc.line(2).from);
    expect(spy).toHaveBeenCalledWith(view.state.doc.line(2).from, { y: "center" });
    expect(consumePendingGoToLine("tab-1")).toBeUndefined();
    setEditorScrollOffset("tab-1", "source", 3000);
    expect(chooseEditorRestore("tab-1", "source", true)).toBe("scroll");
    expect(consumeSourcePendingNav(view, "tab-1")).toBe(false);
    view.destroy();
  });
});

describe("goToLine shortcut and command", () => {
  it("uses Ctrl-g on macOS and Alt-g on Windows/Linux, with no duplicate chord", () => {
    const row = DEFAULT_SHORTCUTS.find((s) => s.id === "goToLine");
    expect(row?.defaultKey).toBe("Ctrl-g");
    expect(row?.defaultKeyOther).toBe("Alt-g");
    expect(row?.menuId).toBeUndefined();
    // Resolved-chord uniqueness is per platform in shortcutDefinitions.test.ts.
    expect(canonicalizeChordString("Ctrl-g", "mac")).not.toBe(canonicalizeChordString("Mod-g", "mac"));
    expect(canonicalizeChordString("Alt-g", "other")).not.toBe(canonicalizeChordString("Mod-g", "other"));
  });

  it("registers editor.goToLine and points the keybinding at it", () => {
    _resetCommandBus();
    registerViewCommands();
    expect(getCommand("editor.goToLine")).toBeDefined();
    const binding = KEYBINDINGS.find((b) => "shortcutId" in b && b.shortcutId === "goToLine");
    expect(binding?.kind).toBe("command");
    expect(binding && "commandId" in binding && binding.commandId).toBe("editor.goToLine");
    expect(binding?.ime).toBe("chord-exempt");
    expect(binding?.when?.({ activeScopes: ["window", "input"] })).toBe(false);
    expect(binding?.when?.({ activeScopes: ["window", "editor-source"] })).toBe(true);
    expect(binding?.when?.({ activeScopes: ["window", "editor-wysiwyg"] })).toBe(true);
  });
});

describe("goToLine session", () => {
  function fakeTiptap(view: PmView, focused: boolean): TiptapEditor {
    return { view, isFocused: focused, isDestroyed: false } as unknown as TiptapEditor;
  }

  it("jumps the focused source view and ignores a range-shaped input", () => {
    const view = cmView("one\ntwo\nthree");
    setSourceFocus(view, true);
    useEditorStore.getState().setActiveSourceView(view, "tab-1");
    openGoToLine("main");
    submitGoToLine("601-602");
    expect(getGoToLineSession().open).toBe(true);
    expect(getGoToLineSession().error).toBe(true);
    expect(view.state.selection.main.anchor).toBe(0);
    submitGoToLine("2");
    expect(view.state.selection.main.anchor).toBe(view.state.doc.line(2).from);
    expect(getGoToLineSession().open).toBe(false);
    view.destroy();
  });

  it("keeps the captured surface when the popup is reopened without editor focus", () => {
    const source = cmView("one\ntwo");
    setSourceFocus(source, true);
    useEditorStore.getState().setActiveSourceView(source, "tab-1");
    openGoToLine("main");
    const first = getGoToLineSession().nonce;
    setSourceFocus(source, false);
    openGoToLine("main");
    expect(getGoToLineSession().nonce).toBe(first + 1);
    expect(getGoToLineSession().surface.kind).toBe("source");
    source.destroy();
  });

  it("follows the focused preview instead of the markdown-split source default", () => {
    const source = cmView("one\ntwo\nthree");
    useEditorStore.getState().setActiveSourceView(source, "tab-1");
    const preview = pmView([p(1, "Title"), p(8, "Body")]);
    bindSplitPreviewEditor(fakeTiptap(preview, true));
    useUIStore.setState({ sourceMode: false, markdownSplitView: true });
    useTabStore.setState({
      tabs: {
        main: [{ id: "tab-1", kind: "document", title: "a.md", filePath: "/a.md", isPinned: false, formatId: "markdown" }],
      },
      activeTabId: { main: "tab-1" },
    });
    openGoToLine("main");
    submitGoToLine("3");
    expect(preview.state.selection instanceof NodeSelection).toBe(true);
    expect(preview.state.doc.nodeAt(preview.state.selection.from)?.textContent).toBe("Title");
    expect(source.state.selection.main.anchor).toBe(0);
    source.destroy();
    preview.destroy();
  });

  it("jumps the already-visible Source editor when the formatted view has no source lines", () => {
    const source = cmView("one\ntwo\nthree\nfour");
    useEditorStore.getState().setActiveSourceView(source, "tab-1");
    const preview = pmView([p(null, "Plain")]);
    useEditorStore.getState().setActiveWysiwygEditor(fakeTiptap(preview, true), "tab-1");
    useTabStore.setState({
      tabs: {
        main: [{ id: "tab-1", kind: "document", title: "a.md", filePath: "/a.md", isPinned: false, formatId: "markdown" }],
      },
      activeTabId: { main: "tab-1" },
    });
    useUIStore.setState({ sourceMode: true, markdownSplitView: true });
    openGoToLine("main");
    submitGoToLine("3");
    expect(getGoToLineSession().unmapped).toBe(true);
    confirmGoToLineInSource();
    expect(source.state.selection.main.anchor).toBe(source.state.doc.line(3).from);
    expect(consumePendingGoToLine("tab-1")).toBeUndefined();
    expect(getGoToLineSession().open).toBe(false);
    source.destroy();
    preview.destroy();
  });

  it("offers a source switch when the formatted view has no source lines", () => {
    const preview = pmView([p(null, "Plain")]);
    useEditorStore.getState().setActiveWysiwygEditor(fakeTiptap(preview, true), "tab-1");
    useTabStore.setState({
      tabs: {
        main: [{ id: "tab-1", kind: "document", title: "a.md", filePath: "/a.md", isPinned: false, formatId: "markdown" }],
      },
      activeTabId: { main: "tab-1" },
    });
    useUIStore.setState({ sourceMode: false, markdownSplitView: false });
    openGoToLine("main");
    const before = preview.state.selection.anchor;
    submitGoToLine("4");
    expect(preview.state.selection.anchor).toBe(before);
    expect(getGoToLineSession().unmapped).toBe(true);
    expect(getGoToLineSession().open).toBe(true);
    confirmGoToLineInSource();
    expect(useUIStore.getState().sourceMode).toBe(true);
    expect(consumePendingGoToLine("tab-1")).toBe(4);
    expect(getGoToLineSession().open).toBe(false);
    preview.destroy();
  });

  it("closes on demand", () => {
    openGoToLine("main");
    closeGoToLine();
    expect(getGoToLineSession().open).toBe(false);
  });
});
