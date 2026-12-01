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
}

interface Instrumentation {
  /** ForeignObjects the patch moved back onto their existing parent. */
  remounted: Element[];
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
  const originalAppendChild = Node.prototype.appendChild;
  const simulate = options.stale !== undefined || options.throwForForeignObject === true;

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
      if (options.throwForForeignObject) {
        throw new Error("getBBox is not available for foreignObject");
      }
      if (options.stale?.(this) ?? true) {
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
  }

  Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
    if (node instanceof Element && node.tagName === "foreignObject" && node.parentNode === this) {
      remounted.push(node);
    }
    return originalAppendChild.call(this, node) as T;
  };

  return {
    remounted,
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

describe("stale-bbox reflow (#1775), real WebKit", () => {
  it("re-mounts a label whose getBBox still reports the pre-resize box", async () => {
    const hooks = instrument({ stale: () => true });
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "stale-small");
      expect(hooks.remounted.length).toBeGreaterThan(0);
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
      expect(hooks.remounted.some((element) => element.textContent?.includes("WWWW"))).toBe(true);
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
      expect(hooks.remounted.some((element) => element.textContent?.includes(TICKET))).toBe(true);
    } finally {
      hooks.restore();
    }
  });

  it("does not re-mount when the engine recomputes correctly", async () => {
    const hooks = instrument();
    try {
      await render('flowchart LR\n  A["Hello"] --> B["World"]', "correct-engine");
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
