/**
 * Tests for useEditorWidthResize.
 *
 * Covers the symmetric pixel→em mapping (2× pointer delta so the dragged edge
 * tracks the cursor), live CSS painting during a drag with a single store
 * commit on release, unlimited snapping and bounds, keyboard steps, double-click
 * reset, fontSize-based conversion, and listener/body-style cleanup on
 * release/blur/unmount.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  DEFAULT_EDITOR_WIDTH_EM,
  EDITOR_WIDTH_SNAP_EM,
  KEYBOARD_STEP_EM,
  KEYBOARD_STEP_LARGE_EM,
  MAX_EDITOR_WIDTH_EM,
  MIN_EDITOR_WIDTH_EM,
  UNLIMITED_SNAP_PX,
  resolveEditorWidth,
  stepEditorWidth,
  useEditorWidthResize,
  type EditorWidthSide,
} from "./useEditorWidthResize";

interface Layout {
  content: HTMLElement;
  frame: HTMLElement;
  editor: HTMLElement;
  left: HTMLElement;
  right: HTMLElement;
}

function buildLayout(opts: {
  rendered?: number;
  container?: number;
  fontSize?: number;
  editorWidth?: number;
} = {}): Layout {
  const {
    rendered = 900,
    container = 1400,
    fontSize = 18,
    editorWidth = 50,
  } = opts;
  document.body.innerHTML = "";
  const content = document.createElement("div");
  content.className = "editor-content";
  content.setAttribute("data-active-editor", "wysiwyg");
  Object.defineProperty(content, "clientWidth", {
    configurable: true,
    value: container,
  });
  const frame = document.createElement("div");
  frame.className = "editor-width-frame";
  const left = document.createElement("div");
  left.className =
    "editor-width-resize-handle editor-width-resize-handle--left";
  const editor = document.createElement("div");
  editor.className = "tiptap-editor";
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
  const right = document.createElement("div");
  right.className =
    "editor-width-resize-handle editor-width-resize-handle--right";
  frame.append(left, editor, right);
  content.append(frame);
  document.body.append(content);

  const store = useSettingsStore.getState();
  store.updateAppearanceSetting("fontSize", fontSize);
  store.updateAppearanceSetting("editorWidth", editorWidth);
  return { content, frame, editor, left, right };
}

let layout: Layout;

function mouseDown(
  side: EditorWidthSide,
  clientX: number,
  target?: HTMLElement,
): React.MouseEvent<HTMLElement> {
  return {
    preventDefault: vi.fn(),
    clientX,
    currentTarget: target ?? (side === "left" ? layout.left : layout.right),
  } as unknown as React.MouseEvent<HTMLElement>;
}

function mouseMove(clientX: number): void {
  document.dispatchEvent(new MouseEvent("mousemove", { clientX }));
}

function mouseUp(): void {
  document.dispatchEvent(new MouseEvent("mouseup"));
}

function fireBlur(): void {
  window.dispatchEvent(new Event("blur"));
}

function keyDown(key: string, opts: { shiftKey?: boolean } = {}) {
  return {
    key,
    shiftKey: !!opts.shiftKey,
    preventDefault: vi.fn(),
  } as unknown as React.KeyboardEvent<HTMLElement>;
}

const storedWidth = () => useSettingsStore.getState().appearance.editorWidth;
const editorVar = () =>
  document.documentElement.style.getPropertyValue("--editor-width");

beforeEach(() => {
  useSettingsStore.getState().resetSettings();
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
  document.documentElement.style.removeProperty("--editor-width");
  layout = buildLayout();
});

describe("resolveEditorWidth (pure)", () => {
  it("snaps to the em grid and keeps a precise CSS width for live painting", () => {
    // 900px = 50em start; +50px pointer → +100px total → 1000px = 55.56em → 56em
    expect(resolveEditorWidth(1000, 1400, 18)).toEqual({
      em: 56,
      cssWidth: "55.56em",
    });
  });

  it("snaps to the clean 1em granularity", () => {
    expect(EDITOR_WIDTH_SNAP_EM).toBe(1);
    expect(resolveEditorWidth(18 * 63.6, 2000, 18).em).toBe(64);
  });

  it("clamps to the lower bound", () => {
    const target = resolveEditorWidth(0, 1400, 18);
    expect(target.em).toBe(MIN_EDITOR_WIDTH_EM);
    expect(target.cssWidth).toBe(`${MIN_EDITOR_WIDTH_EM}.00em`);
  });

  it("clamps to the upper bound when the container is much wider", () => {
    const target = resolveEditorWidth(18 * 400, 18 * 500, 18);
    expect(target.em).toBe(MAX_EDITOR_WIDTH_EM);
  });

  it("snaps to Unlimited (em 0) when the raw width reaches the container edge", () => {
    expect(
      resolveEditorWidth(1400 - UNLIMITED_SNAP_PX, 1400, 18),
    ).toEqual({ em: 0, cssWidth: "none" });
    expect(resolveEditorWidth(1500, 1400, 18)).toEqual({
      em: 0,
      cssWidth: "none",
    });
  });

  it("stays finite just below the unlimited snap threshold", () => {
    const target = resolveEditorWidth(
      1400 - UNLIMITED_SNAP_PX - 1,
      1400,
      18,
    );
    expect(target.em).toBeGreaterThan(0);
    expect(target.em).toBeLessThanOrEqual(MAX_EDITOR_WIDTH_EM);
  });

  it("uses the base fontSize for the em conversion", () => {
    // fontSize 20: 1200px → 60em
    expect(resolveEditorWidth(1200, 2000, 20).em).toBe(60);
  });

  it("caps the floor at the container width on a tiny window", () => {
    // container 300px < 24em×18px = 432px: must not jump wider than the window
    const target = resolveEditorWidth(250, 300, 18);
    expect(target.em).toBe(MIN_EDITOR_WIDTH_EM);
    expect(parseFloat(target.cssWidth)).toBeLessThanOrEqual(300 / 18 + 0.01);
  });
});

describe("stepEditorWidth (pure)", () => {
  it("steps within bounds and snaps", () => {
    expect(stepEditorWidth(50, 1, 50)).toBe(51);
    expect(stepEditorWidth(50, -5, 50)).toBe(45);
    expect(stepEditorWidth(25, -5, 25)).toBe(MIN_EDITOR_WIDTH_EM);
    expect(stepEditorWidth(199, 5, 199)).toBe(MAX_EDITOR_WIDTH_EM);
  });

  it("shifts out of Unlimited using the rendered width when narrowing", () => {
    expect(stepEditorWidth(0, -1, 50)).toBe(49);
    expect(stepEditorWidth(0, -5, 72)).toBe(67);
  });

  it("stays Unlimited when told to widen", () => {
    expect(stepEditorWidth(0, 1, 50)).toBe(0);
  });

  it("falls back to the default width when rendered width is unmeasurable", () => {
    expect(stepEditorWidth(0, -1, 0)).toBe(DEFAULT_EDITOR_WIDTH_EM - 1);
  });
});

describe("useEditorWidthResize — drag", () => {
  it("drags the right handle symmetrically: +50px pointer widens 2× and tracks 1:1", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    const writes: number[] = [];
    const unsub = useSettingsStore.subscribe((state) => {
      writes.push(state.appearance.editorWidth);
    });

    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(150));

    // Pointer moved +50px; width moved +100px → 1000px = 55.555em
    expect(editorVar()).toBe("55.56em");
    expect(result.current.liveWidth).toBe(56);
    // No store write during the drag.
    expect(writes).toEqual([]);
    expect(storedWidth()).toBe(50);

    act(() => mouseUp());
    expect(writes).toEqual([56]);
    expect(storedWidth()).toBe(56);
    expect(editorVar()).toBe("56em");
    expect(result.current.liveWidth).toBeNull();
    unsub();
  });

  it("drags the left handle symmetrically: -50px pointer widens 2×", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("left", mouseDown("left", 500));
    });
    act(() => mouseMove(450));

    expect(editorVar()).toBe("55.56em");
    expect(result.current.liveWidth).toBe(56);

    act(() => mouseUp());
    expect(storedWidth()).toBe(56);
  });

  it("uses the base fontSize for the px → em conversion", () => {
    useSettingsStore.getState().updateAppearanceSetting("fontSize", 20);
    layout = buildLayout({ rendered: 1000, container: 2000, fontSize: 20, editorWidth: 50 });
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(200)); // +100px → +200px → 1200px / 20 = 60em

    expect(result.current.liveWidth).toBe(60);
    act(() => mouseUp());
    expect(storedWidth()).toBe(60);
  });

  it("initializes startWidth from the rendered editor width when Unlimited", () => {
    layout = buildLayout({ rendered: 1400, container: 1400, editorWidth: 0 });
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 1200));
    });
    // Drag inward 100px → 1400 - 200 = 1200px = 66.67em → 67em (NOT 0 - 200)
    act(() => mouseMove(1100));

    expect(result.current.liveWidth).toBe(67);
    act(() => mouseUp());
    expect(storedWidth()).toBe(67);
  });

  it("starts from the rendered width on a narrow window where the stored width exceeds the container", () => {
    // Stored 80em at 18px is 1440px, but the container only renders 800px.
    layout = buildLayout({ rendered: 800, container: 800, editorWidth: 80 });
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 500));
    });
    // Inward 50px → 800 - 100 = 700px = 38.89em → 39em (not Unlimited, not 74em)
    act(() => mouseMove(450));

    expect(result.current.liveWidth).toBe(39);
    act(() => mouseUp());
    expect(storedWidth()).toBe(39);
  });

  it("snaps to Unlimited when dragged past the container edge", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(400)); // raw 900 + 600 = 1500 ≥ 1400 - 12

    expect(editorVar()).toBe("none");
    expect(result.current.liveWidth).toBe(0);

    act(() => mouseUp());
    expect(storedWidth()).toBe(0);
    expect(editorVar()).toBe("none");
  });

  it("clamps inward drags to the lower bound", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(-1000));

    expect(result.current.liveWidth).toBe(MIN_EDITOR_WIDTH_EM);
    act(() => mouseUp());
    expect(storedWidth()).toBe(MIN_EDITOR_WIDTH_EM);
  });

  it("clamps outward drags to the upper bound on a wide container", () => {
    layout = buildLayout({ rendered: 900, container: 5000, editorWidth: 50 });
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(2100)); // raw 4900 < container-12, clamped to 200em

    expect(result.current.liveWidth).toBe(MAX_EDITOR_WIDTH_EM);
    act(() => mouseUp());
    expect(storedWidth()).toBe(MAX_EDITOR_WIDTH_EM);
  });

  it("a press with no movement commits nothing and leaves the CSS var alone", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseUp());

    expect(storedWidth()).toBe(50);
    expect(editorVar()).toBe("");
    expect(result.current.liveWidth).toBeNull();
  });

  it("sets body cursor and userSelect during drag and cleans them up on release", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    expect(document.body.style.cursor).toBe("col-resize");
    expect(document.body.style.userSelect).toBe("none");

    act(() => mouseMove(105)); // +5px → +10px → 910px = 50.56em → 51em
    act(() => mouseUp());
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");

    act(() => mouseMove(300));
    expect(editorVar()).toBe("51em");
    expect(storedWidth()).toBe(51);
  });

  it("window blur ends the drag, commits the on-screen width and removes listeners", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(140)); // +80px → 980px = 54.44em → 54em

    act(() => fireBlur());
    expect(document.body.style.cursor).toBe("");
    expect(storedWidth()).toBe(54);
    expect(result.current.liveWidth).toBeNull();

    act(() => mouseMove(500));
    expect(editorVar()).toBe("54em");
    expect(storedWidth()).toBe(54);
  });

  it("unmount mid-drag cleans up and commits the dragged width", () => {
    const { result, unmount } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(130)); // +60px → 960px = 53.33em → 53em

    unmount();
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
    expect(storedWidth()).toBe(53);

    act(() => mouseMove(500));
    act(() => mouseUp());
    expect(storedWidth()).toBe(53);
  });

  it("a second mousedown ends the first drag before starting the next", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100));
    });
    act(() => mouseMove(120)); // first drag: +40px → 940px = 52.22em → 52em
    expect(storedWidth()).toBe(50);

    act(() => {
      result.current.handleResizeStart("left", mouseDown("left", 200));
    });
    // The interrupted drag committed its width first.
    expect(storedWidth()).toBe(52);

    act(() => mouseMove(180)); // second drag: +40px → 52em (rendered stays 900 in jsdom)
    act(() => mouseUp());
    expect(storedWidth()).toBe(52);

    act(() => mouseMove(600));
    act(() => mouseUp());
    expect(storedWidth()).toBe(52);
  });

  it("falls back to the stored width when the handle sits outside a frame", () => {
    const orphan = document.createElement("div");
    document.body.append(orphan);
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => {
      result.current.handleResizeStart("right", mouseDown("right", 100, orphan));
    });
    act(() => mouseMove(120)); // +20px → +40px → 940px → 52em
    act(() => mouseUp());

    expect(storedWidth()).toBe(52);
  });
});

describe("useEditorWidthResize — keyboard", () => {
  it("ArrowRight widens by one em step and prevents default", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    const evt = keyDown("ArrowRight");
    act(() => result.current.handleResizeKeyDown(evt));

    expect(storedWidth()).toBe(50 + KEYBOARD_STEP_EM);
    expect(editorVar()).toBe(`${50 + KEYBOARD_STEP_EM}em`);
    expect(evt.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("ArrowLeft narrows by one em step", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() => result.current.handleResizeKeyDown(keyDown("ArrowLeft")));
    expect(storedWidth()).toBe(50 - KEYBOARD_STEP_EM);
  });

  it("Shift+ArrowRight uses the larger step", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    act(() =>
      result.current.handleResizeKeyDown(
        keyDown("ArrowRight", { shiftKey: true }),
      ),
    );
    expect(storedWidth()).toBe(50 + KEYBOARD_STEP_LARGE_EM);
    expect(KEYBOARD_STEP_LARGE_EM).toBeGreaterThan(KEYBOARD_STEP_EM);
  });

  it("clamps at the lower and upper bounds", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    useSettingsStore.getState().updateAppearanceSetting("editorWidth", MIN_EDITOR_WIDTH_EM);
    act(() => result.current.handleResizeKeyDown(keyDown("ArrowLeft")));
    expect(storedWidth()).toBe(MIN_EDITOR_WIDTH_EM);

    useSettingsStore.getState().updateAppearanceSetting("editorWidth", MAX_EDITOR_WIDTH_EM);
    act(() => result.current.handleResizeKeyDown(keyDown("ArrowRight")));
    expect(storedWidth()).toBe(MAX_EDITOR_WIDTH_EM);
  });

  it("narrows out of Unlimited from the rendered width; widening stays Unlimited", () => {
    layout = buildLayout({ rendered: 900, container: 1400, editorWidth: 0 });
    const { result } = renderHook(() => useEditorWidthResize());
    act(() =>
      result.current.handleResizeKeyDown({
        ...keyDown("ArrowRight"),
        currentTarget: layout.right,
      } as unknown as React.KeyboardEvent<HTMLElement>),
    );
    expect(storedWidth()).toBe(0);

    act(() =>
      result.current.handleResizeKeyDown({
        ...keyDown("ArrowLeft"),
        currentTarget: layout.right,
      } as unknown as React.KeyboardEvent<HTMLElement>),
    );
    expect(storedWidth()).toBe(49);
    expect(editorVar()).toBe("49em");
  });

  it("ignores other keys without preventing default", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    const evt = keyDown("Tab");
    act(() => result.current.handleResizeKeyDown(evt));

    expect(storedWidth()).toBe(50);
    expect(evt.preventDefault).not.toHaveBeenCalled();
  });
});

describe("useEditorWidthResize — double-click reset", () => {
  it("resets a custom width to the default", () => {
    useSettingsStore.getState().updateAppearanceSetting("editorWidth", 64);
    const { result } = renderHook(() => useEditorWidthResize());
    const evt = { preventDefault: vi.fn() } as unknown as React.MouseEvent<HTMLElement>;
    act(() => result.current.handleDoubleClick(evt));

    expect(storedWidth()).toBe(DEFAULT_EDITOR_WIDTH_EM);
    expect(editorVar()).toBe(`${DEFAULT_EDITOR_WIDTH_EM}em`);
    expect(evt.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("toggles between the default and Unlimited", () => {
    const { result } = renderHook(() => useEditorWidthResize());
    const evt = () => ({ preventDefault: vi.fn() }) as unknown as React.MouseEvent<HTMLElement>;

    act(() => result.current.handleDoubleClick(evt()));
    expect(storedWidth()).toBe(0);
    expect(editorVar()).toBe("none");

    act(() => result.current.handleDoubleClick(evt()));
    expect(storedWidth()).toBe(DEFAULT_EDITOR_WIDTH_EM);
    expect(editorVar()).toBe(`${DEFAULT_EDITOR_WIDTH_EM}em`);
  });
});
