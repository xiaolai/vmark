// @vitest-environment node
/**
 * The host-editors seam.
 *
 * @coordinates-with plugins/shared/hostEditors.ts
 * @module plugins/shared/hostEditors.test
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostEditors, bindHostEditors, resetHostEditors } from "./hostEditors";

afterEach(resetHostEditors);

describe("the unbound defaults report no editor mounted", () => {
  it("returns a null view for both surfaces rather than throwing", () => {
    // Every caller already guards on a null view — a toolbar click before the
    // editor mounts is a real case — so this yields a toolbar that accepts no
    // action rather than one that crashes.
    expect(hostEditors.source().editorView).toBeNull();
    expect(hostEditors.wysiwyg().editorView).toBeNull();
  });
});

describe("binding", () => {
  it("routes each surface to its own binding", () => {
    const source = { editorView: { cm: true }, context: { line: 1 } };
    const wysiwyg = { editorView: { pm: true }, editor: { tiptap: true } };
    bindHostEditors({ source: () => source, wysiwyg: () => wysiwyg });
    expect(hostEditors.source()).toBe(source);
    expect(hostEditors.wysiwyg()).toBe(wysiwyg);
  });

  it("reads FRESH on every call, so a remount is not captured stale", () => {
    let view: unknown = { first: true };
    bindHostEditors({ wysiwyg: () => ({ editorView: view }) });
    expect(hostEditors.wysiwyg().editorView).toEqual({ first: true });
    view = { second: true };
    expect(hostEditors.wysiwyg().editorView).toEqual({ second: true });
  });

  it("rebinding replaces rather than merges, and the unset half falls back", () => {
    bindHostEditors({ source: () => ({ editorView: { cm: true } }) });
    // `wysiwyg` was never bound, so it is the default, not a leftover.
    expect(hostEditors.wysiwyg().editorView).toBeNull();
    bindHostEditors({});
    expect(hostEditors.source().editorView).toBeNull();
  });
});

describe("the active-source-view and report members", () => {
  it("default to no view and a swallowed report", () => {
    expect(hostEditors.activeSourceView()).toBeNull();
    expect(() => hostEditors.reportSourceContext({}, {})).not.toThrow();
  });

  it("routes both to the binding", () => {
    const view = { cm: true };
    const reportSourceContext = vi.fn();
    bindHostEditors({ activeSourceView: () => view, reportSourceContext });
    expect(hostEditors.activeSourceView()).toBe(view);
    hostEditors.reportSourceContext({ line: 3 }, view);
    expect(reportSourceContext).toHaveBeenCalledWith({ line: 3 }, view);
  });
});

describe("the context-menu source-view members", () => {
  it("default to swallowing both reports", () => {
    expect(() => hostEditors.setContextMenuSourceView({})).not.toThrow();
    expect(() => hostEditors.clearContextMenuSourceView({})).not.toThrow();
  });

  it("route the pane the menu opened on, and its teardown, to the binding", () => {
    const pane = { cm: "左" };
    const setContextMenuSourceView = vi.fn();
    const clearContextMenuSourceView = vi.fn();
    bindHostEditors({ setContextMenuSourceView, clearContextMenuSourceView });

    hostEditors.setContextMenuSourceView(pane);
    hostEditors.clearContextMenuSourceView(pane);

    expect(setContextMenuSourceView).toHaveBeenCalledWith(pane);
    expect(clearContextMenuSourceView).toHaveBeenCalledWith(pane);
  });
});
