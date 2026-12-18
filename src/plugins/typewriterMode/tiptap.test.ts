// @vitest-environment node
/**
 * Tests for typewriterMode extension — managed scroll animation, geometry,
 * retargeting, and plugin lifecycle.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock CSS import
vi.mock("./typewriter-mode.css", () => ({}));
const mockMotion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@/utils/motion", () => ({
  prefersReducedMotion: () => mockMotion.reduced,
}));

/**
 * Stands in for the HOST's answer.
 *
 * This used to mock the app's UI store and rely on the plugin reading it —
 * the coupling that stopped it shipping standalone (ADR-015). The plugin takes
 * an `isEnabled` predicate now; these cases flip this instead.
 */
const hostState = { enabled: false };

import { typewriterModeExtension, typewriterScrollStep } from "./tiptap";

/** Helper: create the plugin and get the view factory */
function getPlugin() {
  const plugins = typewriterModeExtension.config.addProseMirrorPlugins!.call({
    name: "typewriterMode",
    options: { isEnabled: () => hostState.enabled },
    storage: {},
    parent: null as never,
    editor: {} as never,
    type: "extension" as never,
  });
  return plugins[0];
}

type PendingFrame = { id: number; cb: FrameRequestCallback };

interface ScrollerOptions {
  initialScrollTop?: number;
  maxScrollTop?: number;
  containerTop?: number;
  containerHeight?: number;
}

/** A scroll container with integer scrollTop and optional max clamping. */
function createScroller(opts: ScrollerOptions = {}) {
  const { initialScrollTop = 0, maxScrollTop = Infinity, containerTop = 0, containerHeight = 600 } = opts;
  let scrollTop = initialScrollTop;
  const scrollTo = vi.fn();
  const scrollBy = vi.fn();
  const scroller = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(value: number) {
      scrollTop = Math.max(0, Math.min(maxScrollTop, Math.round(value)));
    },
    getBoundingClientRect: () => ({ top: containerTop, height: containerHeight }),
    scrollTo,
    scrollBy,
  };
  return { scroller, scrollTo, scrollBy };
}

/**
 * Mock view whose caret has a fixed DOCUMENT position while its viewport
 * coordinate follows scrollTop — the geometry relationship WebKit exposes.
 */
function createView(argv: {
  caretDocTop: number;
  scroller?: ReturnType<typeof createScroller>["scroller"] | null;
  hasContainer?: boolean;
  fallbackParent?: boolean;
  coordsThrows?: boolean;
  selectionFrom?: number;
}) {
  const {
    caretDocTop,
    scroller,
    hasContainer = true,
    fallbackParent = false,
    coordsThrows = false,
    selectionFrom = 5,
  } = argv;
  const container = hasContainer ? (scroller ?? createScroller().scroller) : null;
  const selection = { from: selectionFrom, eq: vi.fn((_other: unknown) => false) };
  const view = {
    state: { selection },
    coordsAtPos: coordsThrows
      ? vi.fn(() => {
          throw new Error("invalid pos");
        })
      : vi.fn(() => {
          const top = caretDocTop - (container ? container.scrollTop : 0);
          return { top, left: 0, bottom: top + 20 };
        }),
    dom: {
      closest: vi.fn(() => (fallbackParent ? null : container)),
      parentElement: fallbackParent ? container : container,
    },
  };
  const prevState = { selection: { from: selectionFrom } };
  return { view, prevState, container, selection };
}

/** Drive the mock rAF queue; returns scrollTop after each executed frame. */
function runAnimation(
  queue: PendingFrame[],
  scroller: { scrollTop: number },
  { startTime = 0, stepMs = 16, maxFrames = 200 } = {},
): number[] {
  const positions: number[] = [];
  let time = startTime;
  for (let i = 0; i < maxFrames && queue.length > 0; i += 1) {
    const item = queue.shift()!;
    item.cb(time);
    positions.push(scroller.scrollTop);
    time += stepMs;
  }
  return positions;
}

/** Advance the plugin past its initial update skip window. */
function prime(viewObj: { update: (v: never, p: never) => void }, view: unknown, prevState: unknown) {
  for (let i = 0; i < 3; i += 1) viewObj.update(view as never, prevState as never);
}

function expectMonotonicTowards(positions: number[], target: number) {
  for (let i = 1; i < positions.length; i += 1) {
    if (target >= positions[0]) {
      expect(positions[i]).toBeGreaterThanOrEqual(positions[i - 1]);
    } else {
      expect(positions[i]).toBeLessThanOrEqual(positions[i - 1]);
    }
  }
  for (const pos of positions) {
    if (target >= positions[0]) expect(pos).toBeLessThanOrEqual(target);
    else expect(pos).toBeGreaterThanOrEqual(target);
  }
}

describe("typewriterScrollStep", () => {
  it("snaps straight to the target when reduced motion is requested", () => {
    expect(typewriterScrollStep(0, 160, 16, true)).toBe(160);
    expect(typewriterScrollStep(300, 110, 16, true)).toBe(110);
  });

  it("snaps to the target once within the settle epsilon", () => {
    expect(typewriterScrollStep(159, 160, 16, false)).toBe(160);
    expect(typewriterScrollStep(111, 110, 16, false)).toBe(110);
    expect(typewriterScrollStep(160, 160, 16, false)).toBe(160);
  });

  it("moves monotonically toward a lower target and never passes it", () => {
    let current = 300;
    const samples = [current];
    for (let i = 0; i < 100 && current !== 110; i += 1) {
      const next = typewriterScrollStep(current, 110, 16, false);
      expect(next).toBeLessThan(current);
      expect(next).toBeGreaterThanOrEqual(110);
      current = next;
      samples.push(current);
    }
    expect(current).toBe(110);
    expect(samples.length).toBeGreaterThan(2);
  });

  it("moves monotonically toward a higher target and never overshoots", () => {
    let current = 0;
    const samples = [current];
    for (let i = 0; i < 100 && current !== 160; i += 1) {
      const next = typewriterScrollStep(current, 160, 16, false);
      expect(next).toBeGreaterThan(current);
      expect(next).toBeLessThanOrEqual(160);
      current = next;
      samples.push(current);
    }
    expect(current).toBe(160);
    expect(samples.length).toBeGreaterThan(2);
  });

  it("always advances at least 1px when more than epsilon remains", () => {
    expect(typewriterScrollStep(0, 10, 0, false)).toBe(1);
    expect(typewriterScrollStep(10, 0, 0, false)).toBe(9);
  });

  it("clamps a huge elapsed step to the target without overshoot", () => {
    expect(typewriterScrollStep(10, 40, 10_000, false)).toBe(40);
    expect(typewriterScrollStep(40, 10, 10_000, false)).toBe(10);
  });
});

describe("typewriterModeExtension", () => {
  let rafQueue: PendingFrame[] = [];
  let nextRafId = 0;
  let originalRAF: typeof globalThis.requestAnimationFrame;
  let originalCAF: typeof globalThis.cancelAnimationFrame;

  beforeEach(() => {
    hostState.enabled = false;
    mockMotion.reduced = false;
    rafQueue = [];
    nextRafId = 0;
    originalRAF = globalThis.requestAnimationFrame;
    originalCAF = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = ++nextRafId;
      rafQueue.push({ id, cb });
      return id;
    });
    globalThis.cancelAnimationFrame = vi.fn((id: number) => {
      const i = rafQueue.findIndex((frame) => frame.id === id);
      if (i >= 0) rafQueue.splice(i, 1);
    });
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRAF;
    globalThis.cancelAnimationFrame = originalCAF;
  });

  function createPluginView() {
    const plugin = getPlugin();
    return (plugin.spec.view as (...args: unknown[]) => {
      update: (view: unknown, prevState: unknown) => void;
      destroy: () => void;
    })();
  }

  it("has the correct name and creates one plugin with a view", () => {
    expect(typewriterModeExtension.name).toBe("typewriterMode");
    expect(typewriterModeExtension.config.addProseMirrorPlugins).toBeDefined();
    const plugin = getPlugin();
    expect(plugin.spec.view).toBeDefined();
  });

  describe("plugin view update", () => {
    it("does nothing when typewriter mode is disabled", () => {
      hostState.enabled = false;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      viewObj.update(view, prevState);

      expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();
      expect(scroller.scrollTop).toBe(0);
    });

    it("ignores updates where the selection has not changed", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState, selection } = createView({ caretDocTop: 400, scroller });
      selection.eq.mockReturnValue(true);

      viewObj.update(view, prevState);
      expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();
    });

    it("skips the first 3 updates after mount, then schedules one frame", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();

      viewObj.update(view, prevState);
      expect(rafQueue).toHaveLength(1);

      // Another update while that frame is pending must not start a second loop.
      viewObj.update(view, prevState);
      expect(rafQueue).toHaveLength(1);
      expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1);
    });

    it("does not scroll when the caret is already within the 30px threshold", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      // target line y = 240; caret y = 250 → offset 10
      const { view, prevState } = createView({ caretDocTop: 250, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      const samples = runAnimation(rafQueue, scroller);

      expect(samples).toEqual([0]);
      expect(scroller.scrollTop).toBe(0);
      expect(rafQueue).toHaveLength(0);
      expect(scroller.scrollTo).not.toHaveBeenCalled();
      expect(scroller.scrollBy).not.toHaveBeenCalled();
    });
  });

  describe("managed scroll animation", () => {
    it("approaches a higher scroll position monotonically with no native smooth scroll", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller, scrollTo, scrollBy } = createScroller({ initialScrollTop: 0 });
      // caret doc y = 400, target line y = 240 → destination scrollTop = 160
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      const positions = runAnimation(rafQueue, scroller);

      expect(positions.length).toBeGreaterThan(2);
      expectMonotonicTowards(positions, 160);
      for (let i = 1; i < positions.length; i += 1) expect(positions[i]).toBeGreaterThan(positions[i - 1]);
      expect(positions.at(-1)).toBe(160);
      expect(scroller.scrollTop).toBe(160);
      expect(rafQueue).toHaveLength(0);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it("approaches a lower scroll position monotonically when the caret is above the target", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller({ initialScrollTop: 300 });
      // caret doc y = 350, target y = 240 → destination scrollTop = 110
      const { view, prevState } = createView({ caretDocTop: 350, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      const positions = runAnimation(rafQueue, scroller);

      expect(positions.length).toBeGreaterThan(2);
      expectMonotonicTowards(positions, 110);
      for (let i = 1; i < positions.length; i += 1) expect(positions[i]).toBeLessThan(positions[i - 1]);
      expect(positions.at(-1)).toBe(110);
      expect(scroller.scrollTop).toBe(110);
      expect(rafQueue).toHaveLength(0);
    });

    it("keeps one destination when updates arrive during an in-flight animation", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);

      const positions: number[] = [];
      let time = 0;
      for (let i = 0; i < 40 && rafQueue.length > 0; i += 1) {
        // A second update arrives on every frame while the scroll is in flight.
        viewObj.update(view, prevState);
        expect(rafQueue).toHaveLength(1);
        const item = rafQueue.shift()!;
        item.cb(time);
        positions.push(scroller.scrollTop);
        time += 16;
      }

      expect(positions.length).toBeGreaterThan(2);
      expectMonotonicTowards(positions, 160);
      for (let i = 1; i < positions.length; i += 1) expect(positions[i]).toBeGreaterThanOrEqual(positions[i - 1]);
      expect(positions.at(-1)).toBe(160);
      expect(rafQueue).toHaveLength(0);
    });

    it("retargets smoothly when the selection moves mid-animation without overshoot", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);

      const positions: number[] = [];
      let time = 0;
      for (let i = 0; i < 2; i += 1) {
        const item = rafQueue.shift()!;
        item.cb(time);
        positions.push(scroller.scrollTop);
        time += 16;
      }
      expect(positions.at(-1)).toBeLessThan(160);

      // Enter again: the caret moves one line lower in the document (400 → 430),
      // so the new destination is 430 - 240 = 190.
      const retargetAt = positions.at(-1)!;
      (view.coordsAtPos as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const top = 430 - scroller.scrollTop;
        return { top, left: 0, bottom: top + 20 };
      });
      viewObj.update(view, prevState);
      expect(rafQueue).toHaveLength(1);

      const after: number[] = [];
      for (let i = 0; i < 60 && rafQueue.length > 0; i += 1) {
        const item = rafQueue.shift()!;
        item.cb(time);
        after.push(scroller.scrollTop);
        time += 16;
      }

      expect(after.length).toBeGreaterThan(1);
      for (let i = 0; i < after.length; i += 1) {
        expect(after[i]).toBeGreaterThanOrEqual(retargetAt);
        expect(after[i]).toBeLessThanOrEqual(190);
        if (i > 0) expect(after[i]).toBeGreaterThanOrEqual(after[i - 1]);
      }
      expect(after.at(-1)).toBe(190);
      expect(rafQueue).toHaveLength(0);
    });

    it("reverses smoothly if a new selection targets the opposite direction", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      // caret doc y = 700 → destination 460
      const { view, prevState } = createView({ caretDocTop: 700, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      let time = 0;
      for (let i = 0; i < 3; i += 1) {
        rafQueue.shift()!.cb(time);
        time += 16;
      }
      const beforeRetarget = scroller.scrollTop;
      expect(beforeRetarget).toBeGreaterThan(200);

      // New caret above: doc y = 300 → destination 60.
      (view.coordsAtPos as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const top = 300 - scroller.scrollTop;
        return { top, left: 0, bottom: top + 20 };
      });
      viewObj.update(view, prevState);
      const after = runAnimation(rafQueue, scroller, { startTime: time });

      expect(after.length).toBeGreaterThan(2);
      expectMonotonicTowards([beforeRetarget, ...after], 60);
      for (let i = 0; i < after.length; i += 1) {
        expect(after[i]).toBeLessThanOrEqual(beforeRetarget);
        expect(after[i]).toBeGreaterThanOrEqual(60);
        if (i > 0) expect(after[i]).toBeLessThanOrEqual(after[i - 1]);
      }
      expect(after.at(-1)).toBe(60);
    });

    it("jumps straight to the target under reduced motion", () => {
      hostState.enabled = true;
      mockMotion.reduced = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      runAnimation(rafQueue, scroller);

      expect(scroller.scrollTop).toBe(160);
      expect(rafQueue).toHaveLength(0);
    });

    it("stops when clamped at the scroll boundary instead of looping forever", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller({ maxScrollTop: 100 });
      const { view, prevState } = createView({ caretDocTop: 400, scroller }); // target 160

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      const positions = runAnimation(rafQueue, scroller);

      expect(positions.length).toBeLessThan(30);
      expect(scroller.scrollTop).toBe(100);
      expect(rafQueue).toHaveLength(0);
    });

    it("stops the next frame when typewriter mode is turned off mid-animation", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      rafQueue.shift()!.cb(0);
      const mid = scroller.scrollTop;
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThan(160);

      hostState.enabled = false;
      rafQueue.shift()!.cb(16);
      expect(scroller.scrollTop).toBe(mid);
      expect(rafQueue).toHaveLength(0);
    });

    it("handles coordsAtPos throwing without scrolling or throwing", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({
        caretDocTop: 400,
        scroller,
        coordsThrows: true,
      });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      expect(() => rafQueue.shift()!.cb(0)).not.toThrow();
      expect(scroller.scrollTop).toBe(0);
      expect(rafQueue).toHaveLength(0);
    });

    it("returns early when no scroll container exists", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { view, prevState } = createView({
        caretDocTop: 400,
        scroller: null,
        hasContainer: false,
      });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      expect(() => rafQueue.shift()!.cb(0)).not.toThrow();
      expect(rafQueue).toHaveLength(0);
    });

    it("falls back to parentElement when closest returns null", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({
        caretDocTop: 400,
        scroller,
        fallbackParent: true,
      });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      runAnimation(rafQueue, scroller);

      expect(scroller.scrollTop).toBe(160);
    });
  });

  describe("plugin view destroy", () => {
    it("cancels a pending rAF on destroy", () => {
      hostState.enabled = true;
      const viewObj = createPluginView();
      const { scroller } = createScroller();
      const { view, prevState } = createView({ caretDocTop: 400, scroller });

      prime(viewObj, view, prevState);
      viewObj.update(view, prevState);
      expect(rafQueue).toHaveLength(1);

      (globalThis.cancelAnimationFrame as ReturnType<typeof vi.fn>).mockClear();
      viewObj.destroy();
      expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
      expect(rafQueue).toHaveLength(0);
    });

    it("does not call cancelAnimationFrame when no rAF is pending", () => {
      const viewObj = createPluginView();
      (globalThis.cancelAnimationFrame as ReturnType<typeof vi.fn>).mockClear();
      viewObj.destroy();
      expect(globalThis.cancelAnimationFrame).not.toHaveBeenCalled();
    });
  });
});
