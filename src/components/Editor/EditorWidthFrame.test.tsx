/**
 * EditorWidthFrame tests.
 *
 * Locks the DOM/ARIA wiring of the WYSIWYG editor-width resize handles and the
 * transient width readout: two focusable vertical separators flanking the
 * editor, aria-valuenow/valuetext reflecting the setting, keyboard and
 * double-click paths reaching the real settings store, and the readout pill
 * appearing during a drag with Unlimited spelled out.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  DEFAULT_EDITOR_WIDTH_EM,
  MAX_EDITOR_WIDTH_EM,
  MIN_EDITOR_WIDTH_EM,
} from "./useEditorWidthResize";
import { EditorWidthFrame } from "./EditorWidthFrame";

const storedWidth = () => useSettingsStore.getState().appearance.editorWidth;

function renderFrame(opts: { hidden?: boolean } = {}) {
  return render(
    <div className="editor-content" data-active-editor="wysiwyg">
      <EditorWidthFrame hidden={opts.hidden === true}>
        <div className="tiptap-editor" data-testid="editor" />
      </EditorWidthFrame>
    </div>,
  );
}

function mockEditorGeometry(rendered = 900, container = 1400) {
  const content = document.querySelector(".editor-content") as HTMLElement;
  Object.defineProperty(content, "clientWidth", {
    configurable: true,
    value: container,
  });
  const editor = document.querySelector(".tiptap-editor") as HTMLElement;
  editor.getBoundingClientRect = () =>
    ({
      width: rendered,
      height: 100,
      top: 0,
      left: 0,
      right: rendered,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

beforeEach(() => {
  useSettingsStore.getState().resetSettings();
  document.documentElement.style.removeProperty("--editor-width");
});

describe("EditorWidthFrame", () => {
  it("renders left and right focusable separators flanking the editor", () => {
    renderFrame();
    const handles = screen.getAllByRole("separator");
    expect(handles).toHaveLength(2);
    expect(handles[0]).toHaveClass("editor-width-resize-handle--left");
    expect(handles[1]).toHaveClass("editor-width-resize-handle--right");
    expect(screen.getByTestId("editor")).toBeInTheDocument();

    for (const handle of handles) {
      expect(handle).toHaveAttribute("aria-orientation", "vertical");
      expect(handle).toHaveAttribute("aria-label", expect.stringMatching(/resize editor width/i));
      expect(handle).toHaveAttribute("aria-valuemin", String(MIN_EDITOR_WIDTH_EM));
      expect(handle).toHaveAttribute("aria-valuemax", String(MAX_EDITOR_WIDTH_EM));
      expect(handle).toHaveAttribute("aria-valuenow", "50");
      expect(handle).toHaveAttribute("aria-valuetext", "50em");
      expect(handle).toHaveAttribute("tabindex", "0");
    }
  });

  it("reflects the stored width in aria-valuenow and a localized Unlimited valuetext", () => {
    useSettingsStore.getState().updateAppearanceSetting("editorWidth", 0);
    renderFrame();
    const handle = screen.getAllByRole("separator")[0];
    expect(handle).toHaveAttribute("aria-valuenow", "0");
    expect(handle).toHaveAttribute("aria-valuetext", "Unlimited");
  });

  it("resizes from the keyboard through the real settings store", () => {
    renderFrame();
    const right = screen.getAllByRole("separator")[1];

    fireEvent.keyDown(right, { key: "ArrowRight" });
    expect(storedWidth()).toBe(51);
    expect(right).toHaveAttribute("aria-valuenow", "51");
    expect(right).toHaveAttribute("aria-valuetext", "51em");

    fireEvent.keyDown(right, { key: "ArrowRight", shiftKey: true });
    expect(storedWidth()).toBe(56);
  });

  it("double-click resets a custom width to the default", () => {
    useSettingsStore.getState().updateAppearanceSetting("editorWidth", 64);
    renderFrame();
    fireEvent.doubleClick(screen.getAllByRole("separator")[0]);
    expect(storedWidth()).toBe(DEFAULT_EDITOR_WIDTH_EM);
  });

  it("shows a transient readout pill during drag and commits on release", () => {
    renderFrame();
    mockEditorGeometry();
    const right = screen.getAllByRole("separator")[1];

    fireEvent.mouseDown(right, { clientX: 100 });
    act(() => {
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 150 }));
    });

    expect(screen.getByRole("status")).toHaveTextContent("56em");
    expect(right).toHaveAttribute("aria-valuenow", "56");
    expect(storedWidth()).toBe(50);

    act(() => {
      document.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(storedWidth()).toBe(56);
  });

  it("spells out Unlimited in the readout when dragged past the container edge", () => {
    renderFrame();
    mockEditorGeometry();
    const right = screen.getAllByRole("separator")[1];

    fireEvent.mouseDown(right, { clientX: 100 });
    act(() => {
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 400 }));
    });

    expect(screen.getByRole("status")).toHaveTextContent("Unlimited");
    expect(right).toHaveAttribute("aria-valuetext", "Unlimited");

    act(() => {
      document.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(storedWidth()).toBe(0);
  });

  it("hides the whole frame (handles included) when hidden", () => {
    const { container } = renderFrame({ hidden: true });
    const frame = container.querySelector(".editor-width-frame") as HTMLElement;
    expect(frame.style.display).toBe("none");
  });
});
