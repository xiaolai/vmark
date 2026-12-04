/**
 * Behavioral coverage for the WebView2 stale-bbox workaround (#1775) in a real
 * engine. jsdom has no layout, so the guard can only be exercised here.
 *
 * The workaround lives in the patched Mermaid chunk: after `labelHelper` /
 * `insertLabel` shrink the label's foreignObject, it re-mounts the element if
 * `getBBox()` still reports the pre-resize box. WebView2 156 keeps that stale
 * measurement; a re-mount forces a recompute.
 *
 * We do not have WebView2 here, so the tests splice in its observable behavior:
 * `setAttribute` records the size the resize replaced, `getBBox` reports that
 * recording, and `appendChild` counts a re-mount (an existing child moved to
 * its existing parent). Everything else runs on real WebKit.
 */
import { describe, expect, it } from "vitest";
import "@/styles/index.css";
import { renderMermaid } from "./index";

const TICKET = "TICKET-ALPHA";
const KANBAN = `kanban
  todo[Todo]
    task[Task one]@{ ticket: '${TICKET}' }`;
/**
 * A multi-line label wide AND tall enough that the pre-resize 1200x1200 box is
 * less than twice the final box on both axes — the old `x2` heuristic missed
 * exactly this shape (the reviewer's 700x650 example).
 */
const LONG_LINE = "W".repeat(80);
const LONG_LABEL = Array.from({ length: 30 }, () => LONG_LINE).join("<br>");
/** Only the long label is present, so its re-mount cannot be masked. */
const LARGE_FLOWCHART = `flowchart LR\n  A["${LONG_LABEL}"]`;

interface InstrumentOptions {
  /** Return the stale (pre-resize) box for matching foreignObjects. */
  stale?: (foreignObject: Element) => boolean;
  /** Make `getBBox()` throw for foreignObjects, as engines without it do. */
  throwForForeignObject?: boolean;
  /** Make `getBBox()` throw only for matching foreignObjects. */
  throwFor?: (foreignObject: Element) => boolean;
  /**
   * Keep the containing group's simulated stale bbox through layout even
   * after the patch re-mounts. Used by the control that proves the fault
   * actually changes the layout.
   */
  persistLayoutFault?: boolean;
}

interface GroupBoxRead {
  /** The label text of the foreignObject the group contains. */
  text: string;
  width: number;
  height: number;
  /** True when the read returned the simulated stale box. */
  stale: boolean;
}

interface Instrumentation {
  /** ForeignObjects the patch moved back onto their existing parent. */
  remounted: Element[];
  /** Every layout-level group bbox read for a stale label, in order. */
  groupBoxes: GroupBoxRead[];
  restore(): void;
}

/**
 * Install prototype hooks for one render.
 *
 * `setAttribute` snapshots the value a width/height write replaces, so the
 * resize write stores the pre-resize box. `getBBox` reports that snapshot for
 * stale foreignObjects and the live attributes (the final box) otherwise.
 * `appendChild` counts a re-mount: the patch moves an existing foreignObject
 * to its current parent, while initial creation appends to a fresh parent.
 */
function instrument(options: InstrumentOptions = {}): Instrumentation {
  const snapshots = new WeakMap<Element, { width: number | null; height: number | null }>();
  const remounted: Element[] = [];
  const remountedSet = new WeakSet<Element>();
  const groupBoxes: GroupBoxRead[] = [];
  // `getBBox` lives on SVGGraphicsElement, so patching SVGElement would be
  // shadowed. Own both props on the foreignObject prototype to keep the
  // simulation scoped to label elements.
  const foreignObjectProto = SVGForeignObjectElement.prototype;
  const originalSetAttribute = foreignObjectProto.setAttribute;
  const originalGetBBox = foreignObjectProto.getBBox;
  const setAttributeDescriptor = Object.getOwnPropertyDescriptor(
    foreignObjectProto,
    "setAttribute",
  );
  const getBBoxDescriptor = Object.getOwnPropertyDescriptor(foreignObjectProto, "getBBox");
  // The layout Mermaid consumes is the SHAPE GROUP's bbox, not the
  // foreignObject's: `updateNodeBounds` reads `element.node().getBBox()` on
  // the group. Simulate WebView2 at that level too, or the viewBox control
  // cannot tell a stale measurement from a healthy one.
  const graphicsProto = SVGGraphicsElement.prototype;
  const originalGroupGetBBox = graphicsProto.getBBox;
  const groupGetBBoxDescriptor = Object.getOwnPropertyDescriptor(graphicsProto, "getBBox");
  const originalAppendChild = Node.prototype.appendChild;
  const simulate =
    options.stale !== undefined ||
    options.throwForForeignObject === true ||
    options.throwFor !== undefined;

  if (simulate) {
    foreignObjectProto.setAttribute = function (
      this: SVGForeignObjectElement,
      name: string,
      value: string,
    ): void {
      if (name === "width" || name === "height") {
        let snapshot = snapshots.get(this);
        if (!snapshot) {
          snapshot = { width: null, height: null };
          snapshots.set(this, snapshot);
        }
        const current = this.getAttribute(name);
        snapshot[name] = current === null ? null : Number.parseFloat(current);
      }
      originalSetAttribute.call(this, name, value);
    };

    foreignObjectProto.getBBox = function (this: SVGForeignObjectElement): DOMRect {
      // After the patch moves the node, WebView2 recomputes it: report the
      // engine's real box so layout can recover.
      if (remountedSet.has(this)) {
        return originalGetBBox.call(this);
      }
      if (options.throwForForeignObject || (options.throwFor?.(this) ?? false)) {
        throw new Error("getBBox is not available for foreignObject");
      }
      // With only `throwFor` set, non-matching labels behave like a healthy
      // engine; `stale` (or the all-stale default) selects the stale shim.
      const stale = options.stale ? options.stale(this) : options.throwFor === undefined;
      if (stale) {
        const snapshot = snapshots.get(this);
        const width = snapshot?.width ?? Number.parseFloat(this.getAttribute("width") ?? "");
        const height = snapshot?.height ?? Number.parseFloat(this.getAttribute("height") ?? "");
        if (Number.isFinite(width) && Number.isFinite(height)) {
          return { x: 0, y: 0, width, height } as DOMRect;
        }
      }
      // Correct engine: the attributes were just resized to the final box.
      return originalGetBBox.call(this);
    };

    // WebView2's stale foreignObject inflates the bbox of every group that
    // contains it; that group bbox is what dagre lays out. Return the stale
    // pre-resize box for such groups until the patch re-mounts the label.
    graphicsProto.getBBox = function (this: SVGGraphicsElement): DOMRect {
      const foreignObject = options.stale ? this.querySelector?.("foreignObject") : null;
      const staleNow =
        foreignObject &&
        options.stale?.(foreignObject) &&
        snapshots.has(foreignObject) &&
        (options.persistLayoutFault || !remountedSet.has(foreignObject));
      if (staleNow) {
        const snapshot = snapshots.get(foreignObject);
        const width = snapshot?.width ?? null;
        const height = snapshot?.height ?? null;
        if (
          typeof width === "number" &&
          typeof height === "number" &&
          Number.isFinite(width) &&
          Number.isFinite(height)
        ) {
          groupBoxes.push({
            text: foreignObject.textContent ?? "",
            width,
            height,
            stale: true,
          });
          return { x: 0, y: 0, width, height } as DOMRect;
        }
      }
      const native = originalGroupGetBBox.call(this);
      if (foreignObject && options.stale?.(foreignObject)) {
        groupBoxes.push({
          text: foreignObject.textContent ?? "",
          width: native.width,
          height: native.height,
          stale: false,
        });
      }
      return native;
    };
  }

  Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
    if (node instanceof Element && node.tagName === "foreignObject" && node.parentNode === this) {
      remounted.push(node);
      remountedSet.add(node);
    }
    return originalAppendChild.call(this, node) as T;
  };

  return {
    remounted,
    groupBoxes,
    restore(): void {
      if (setAttributeDescriptor) {
        Object.defineProperty(foreignObjectProto, "setAttribute", setAttributeDescriptor);
      } else {
        Reflect.deleteProperty(foreignObjectProto, "setAttribute");
      }
      if (getBBoxDescriptor) {
        Object.defineProperty(foreignObjectProto, "getBBox", getBBoxDescriptor);
      } else {
        Reflect.deleteProperty(foreignObjectProto, "getBBox");
      }
      Node.prototype.appendChild = originalAppendChild;
      if (groupGetBBoxDescriptor) {
        Object.defineProperty(graphicsProto, "getBBox", groupGetBBoxDescriptor);
      } else {
        Reflect.deleteProperty(graphicsProto, "getBBox");
      }
    },
  };
}

/** Final width/height of the rendered foreignObject whose text matches. */
function foreignObjectBox(svg: string, text: string): { width: number; height: number } {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const element = [...doc.querySelectorAll("foreignObject")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  return {
    width: Number.parseFloat(element?.getAttribute("width") ?? "0"),
    height: Number.parseFloat(element?.getAttribute("height") ?? "0"),
  };
}

async function render(source: string, id: string): Promise<string> {
  const svg = await renderMermaid(source, id);
  expect(svg).not.toBeNull();
  return svg as string;
}

/** The `viewBox` of a rendered SVG string. */
function viewBoxOf(svg: string): string | null {
  return new DOMParser()
    .parseFromString(svg, "image/svg+xml")
    .documentElement.getAttribute("viewBox");
}

describe("stale-bbox reflow (#1775), real WebKit", () => {
  it("re-mounts a label whose getBBox still reports the pre-resize box", async () => {
    const hooks = instrument({ stale: () => true });
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "stale-small");
      // Each node label is re-mounted exactly once. The SVG can contain other
      // foreignObjects (measurement artefacts) that no label helper patches.
      expect(new Set(hooks.remounted).size).toBe(hooks.remounted.length);
      expect(
        hooks.remounted.filter((element) => element.textContent?.includes("Hello")),
      ).toHaveLength(1);
      expect(
        hooks.remounted.filter((element) => element.textContent?.includes("World")),
      ).toHaveLength(1);
    } finally {
      hooks.restore();
    }
  });

  it("re-mounts a large label the old 2x heuristic missed", async () => {
    // Only the long label reports stale, so a re-mount can only come from it.
    const hooks = instrument({
      stale: (foreignObject) => foreignObject.textContent?.includes("WWWW") ?? false,
    });
    try {
      const svg = await render(LARGE_FLOWCHART, "stale-large");
      // Both axes must cross 600px: with the pre-resize box at 1200x1200, the
      // old `measured > 2 * final` gate then evaluated false on both axes.
      const box = foreignObjectBox(svg, "WWWW");
      expect(box.width).toBeGreaterThanOrEqual(600);
      expect(box.height).toBeGreaterThanOrEqual(600);
      expect(
        hooks.remounted.filter((element) => element.textContent?.includes("WWWW")),
      ).toHaveLength(1);
    } finally {
      hooks.restore();
    }
  });

  it("re-mounts an insertLabel label, not just labelHelper", async () => {
    // Only the ticket insertLabel foreignObject reports stale; the card title
    // (labelHelper) and every other label report their final box.
    const hooks = instrument({
      stale: (foreignObject) => foreignObject.textContent?.includes(TICKET) ?? false,
    });
    try {
      await render(KANBAN, "stale-insert-label");
      expect(
        hooks.remounted.filter((element) => element.textContent?.includes(TICKET)),
      ).toHaveLength(1);
    } finally {
      hooks.restore();
    }
  });

  it("does not re-mount when the engine recomputes correctly", async () => {
    const hooks = instrument();
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "correct-engine");
      await render(KANBAN, "correct-engine-insert-label");
      expect(hooks.remounted).toHaveLength(0);
    } finally {
      hooks.restore();
    }
  });

  it("the simulated stale layout really moves the viewBox", async () => {
    const source = 'flowchart LR\n  A["Hello"] --> B["World"]';
    const healthy = await render(source, "layout-control-healthy");
    const hooks = instrument({ stale: () => true, persistLayoutFault: true });
    try {
      const stale = await render(source, "layout-control-stale");
      expect(hooks.remounted.length).toBeGreaterThan(0);
      expect(viewBoxOf(stale)).not.toBe(viewBoxOf(healthy));
      // The layout measurement itself stayed stale in the control.
      const hello = hooks.groupBoxes.filter((box) => box.text.includes("Hello"));
      expect(hello.length).toBeGreaterThan(0);
      expect(hello[hello.length - 1]).toMatchObject({ stale: true });
      expect(hello[hello.length - 1].width).toBeGreaterThanOrEqual(600);
    } finally {
      hooks.restore();
    }
  });

  it("restores the group bounds the layout consumes after the re-mount", async () => {
    // The fault is injected where Mermaid measures for layout (the shape
    // group's bbox, not just the foreignObject). Clearing it on the patch's
    // re-mount makes the last layout read the engine's real bounds again.
    const hooks = instrument({ stale: () => true });
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "layout-recovered");
      expect(hooks.remounted.length).toBeGreaterThan(0);
      const hello = hooks.groupBoxes.filter((box) => box.text.includes("Hello"));
      expect(hello.length).toBeGreaterThan(0);
      expect(hello[hello.length - 1].stale).toBe(false);
      expect(hello[hello.length - 1].width).toBeLessThan(600);
    } finally {
      hooks.restore();
    }
  });


  it("renders when only the insertLabel foreignObject getBBox throws", async () => {
    // Kanban's own code reads getBBox on other elements; only the ticket label
    // may throw, so the insertLabel catch is what the render depends on.
    const hooks = instrument({
      throwFor: (foreignObject) => foreignObject.textContent?.includes(TICKET) ?? false,
    });
    try {
      await render(KANBAN, "throwing-getbbox-insert-label");
      expect(hooks.remounted).toHaveLength(0);
    } finally {
      hooks.restore();
    }
  });

  it("renders without re-mounting when foreignObject getBBox throws", async () => {
    const hooks = instrument({ throwForForeignObject: true });
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "throwing-getbbox");
      expect(hooks.remounted).toHaveLength(0);
    } finally {
      hooks.restore();
    }
  });
});
