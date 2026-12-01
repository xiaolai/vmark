// @vitest-environment node
// The executor seam keymaps, the toolbar and node views hand actions to.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bindHostEditorActions,
  hostEditorActions,
  resetHostEditorActions,
} from "./hostEditorActions";

afterEach(resetHostEditorActions);

describe("hostEditorActions", () => {
  it("does nothing until bound, and undo/redo decline the chord", () => {
    expect(() => hostEditorActions.run("bold")).not.toThrow();
    expect(() => hostEditorActions.dispatch("bold", "source")).not.toThrow();
    expect(() => hostEditorActions.toggleSourceMode()).not.toThrow();
    expect(hostEditorActions.undo()).toBe(false);
    expect(hostEditorActions.redo()).toBe(false);
  });

  it("hands the bound executor each request intact", () => {
    const run = vi.fn();
    const dispatch = vi.fn();
    const toggleSourceMode = vi.fn();
    bindHostEditorActions({ run, dispatch, toggleSourceMode });

    hostEditorActions.run("setHeading", { level: 2 });
    hostEditorActions.run("italic");
    hostEditorActions.dispatch("heading:3", "wysiwyg");
    hostEditorActions.toggleSourceMode();

    expect(run.mock.calls).toEqual([["setHeading", { level: 2 }], ["italic", undefined]]);
    expect(dispatch.mock.calls).toEqual([["heading:3", "wysiwyg"]]);
    expect(toggleSourceMode).toHaveBeenCalledTimes(1);
  });

  it("returns the bound undo/redo answers, so a handled chord is consumed", () => {
    bindHostEditorActions({ undo: () => true, redo: () => false });

    expect(hostEditorActions.undo()).toBe(true);
    expect(hostEditorActions.redo()).toBe(false);
  });

  it("reads the binding fresh, and reset restores the defaults", () => {
    const captured = hostEditorActions.undo;
    bindHostEditorActions({ undo: () => true });
    expect(captured()).toBe(true);

    resetHostEditorActions();
    expect(hostEditorActions.undo()).toBe(false);
  });
});
