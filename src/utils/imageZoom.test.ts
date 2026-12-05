// @vitest-environment node
/**
 * Pure zoom/pan math for the read-only image viewer.
 *
 * The viewer's coordinate model: the image is laid out at its natural size,
 * centred in the stage, and transformed with `translate(offset) scale(scale)`
 * around its centre. Pointer-anchored zoom keeps the document point under the
 * cursor fixed while the scale changes.
 *
 * @coordinates-with utils/imageZoom.ts
 * @module utils/imageZoom.test
 */

import { describe, expect, it } from "vitest";
import {
  clampPan,
  clampScale,
  fitScale,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  presetScale,
  wheelZoom,
  zoomAtPoint,
  type Size,
  type ZoomState,
} from "./imageZoom";

const SIZE = (width: number, height: number) => ({ width, height });

describe("clampScale", () => {
  it.each([
    ["below the floor", 0.0001, MIN_SCALE],
    ["at the floor", MIN_SCALE, MIN_SCALE],
    ["inside the range", 2.5, 2.5],
    ["at the ceiling", MAX_SCALE, MAX_SCALE],
    ["above the ceiling", 100, MAX_SCALE],
    ["zero", 0, MIN_SCALE],
    ["negative", -3, MIN_SCALE],
  ])("clamps %s", (_label, input, expected) => {
    expect(clampScale(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "falls back to 1 for non-finite %s",
    (input) => {
      expect(clampScale(input)).toBe(1);
    },
  );
});

describe("fitScale", () => {
  it.each([
    ["same size", SIZE(1000, 800), SIZE(1000, 800), 1],
    ["width-bound", SIZE(2000, 1000), SIZE(1000, 1000), 0.5],
    ["height-bound", SIZE(1000, 4000), SIZE(1000, 1000), 0.25],
    ["a small image is not upscaled", SIZE(100, 80), SIZE(1000, 1000), 1],
    ["a single-axis match", SIZE(4000, 2000), SIZE(1000, 1000), 0.25],
  ])("fits %s", (_label, natural, viewport, expected) => {
    expect(fitScale(natural, viewport)).toBeCloseTo(expected);
  });

  it.each([
    ["zero natural width", SIZE(0, 100), SIZE(500, 500)],
    ["zero natural height", SIZE(100, 0), SIZE(500, 500)],
    ["negative natural width", SIZE(-1, 100), SIZE(500, 500)],
    ["zero viewport width", SIZE(100, 100), SIZE(0, 500)],
    ["zero viewport height", SIZE(100, 100), SIZE(500, 0)],
    ["both empty", SIZE(0, 0), SIZE(0, 0)],
    ["an infinite natural width", SIZE(Number.POSITIVE_INFINITY, 100), SIZE(500, 500)],
  ])("returns 1 when %s is unmeasurable", (_label, natural, viewport) => {
    expect(fitScale(natural, viewport)).toBe(1);
  });

  it("lets Fit fall below the wheel-zoom floor", () => {
    // 100,000 px into a 1000×800 stage needs 0.008 — below MIN_SCALE. The
    // floor bounds user zoom, not Fit: clipping here would hide the image's
    // bottom 200 px.
    const scale = fitScale(SIZE(100_000, 100_000), SIZE(1000, 800));
    expect(scale).toBeCloseTo(0.008);
    expect(scale).toBeLessThan(MIN_SCALE);
  });

  it.each([
    ["just below the floor on one axis", SIZE(120_000, 100)],
    ["enormous in both axes", SIZE(100_000, 100_000)],
  ])("fits %s within both stage dimensions", (_label, natural) => {
    const viewport = SIZE(1000, 800);
    const scale = fitScale(natural, viewport);
    expect(Number.isFinite(scale)).toBe(true);
    expect(scale).toBeGreaterThan(0);
    expect(natural.width * scale).toBeLessThanOrEqual(viewport.width + 1e-9);
    expect(natural.height * scale).toBeLessThanOrEqual(viewport.height + 1e-9);
  });
});

describe("presetScale", () => {
  const natural = SIZE(2000, 2000);
  const viewport = SIZE(1000, 1000);

  it.each([
    ["100", 1],
    ["200", 2],
    ["400", 4],
  ] as const)("maps the %s preset to %s×", (preset, expected) => {
    expect(presetScale(preset, natural, viewport)).toBe(expected);
  });

  it("resolves Fit from the stage instead of the preset table", () => {
    expect(presetScale("fit", natural, viewport)).toBe(0.5);
    expect(presetScale("fit", SIZE(100, 100), viewport)).toBe(1);
  });

  it("resolves Fit below the wheel floor for an enormous image", () => {
    expect(presetScale("fit", SIZE(100_000, 100_000), SIZE(1000, 800))).toBeCloseTo(
      0.008,
    );
  });
});

describe("zoomAtPoint — pointer anchoring", () => {
  const center = { x: 500, y: 500 };

  it("keeps a centred image centred when zooming at the centre", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    const next = zoomAtPoint(state, 2, center, center);
    expect(next).toEqual({ scale: 2, offsetX: 0, offsetY: 0 });
  });

  it.each([
    [
      "top-left corner",
      { x: 400, y: 400 },
      { scale: 2, offsetX: 100, offsetY: 100 },
    ],
    [
      "top-right corner",
      { x: 600, y: 400 },
      { scale: 2, offsetX: -100, offsetY: 100 },
    ],
    [
      "bottom-left corner",
      { x: 400, y: 600 },
      { scale: 2, offsetX: 100, offsetY: -100 },
    ],
    [
      "bottom-right corner",
      { x: 600, y: 600 },
      { scale: 2, offsetX: -100, offsetY: -100 },
    ],
  ])("anchors the %s at 2×", (_label, pointer, expected) => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(zoomAtPoint(state, 2, pointer, center)).toEqual(expected);
  });

  it("preserves the anchored point mathematically", () => {
    const state: ZoomState = { scale: 1.5, offsetX: 30, offsetY: -20 };
    const pointer = { x: 640, y: 380 };
    const next = zoomAtPoint(state, 3.25, pointer, center);
    // Screen position of a document point q is centre + offset + q * scale.
    // The point under the pointer before must stay under it after.
    const qx = (pointer.x - center.x - state.offsetX) / state.scale;
    const qy = (pointer.y - center.y - state.offsetY) / state.scale;
    expect(center.x + next.offsetX + qx * next.scale).toBeCloseTo(pointer.x);
    expect(center.y + next.offsetY + qy * next.scale).toBeCloseTo(pointer.y);
  });

  it("zooming out around a corner keeps the same point anchored", () => {
    const state: ZoomState = { scale: 2, offsetX: 100, offsetY: 100 };
    const pointer = { x: 400, y: 400 };
    const next = zoomAtPoint(state, 1, pointer, center);
    expect(next).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });
  });

  it("clamps the requested scale", () => {
    const state: ZoomState = { scale: MAX_SCALE, offsetX: 0, offsetY: 0 };
    expect(zoomAtPoint(state, 1_000, center, center).scale).toBe(MAX_SCALE);
  });

  it("recovers from a corrupt current scale instead of dividing by zero", () => {
    const state: ZoomState = { scale: 0, offsetX: 10, offsetY: 20 };
    expect(zoomAtPoint(state, 2, center, center)).toEqual({
      scale: 2,
      offsetX: 0,
      offsetY: 0,
    });
    expect(zoomAtPoint({ ...state, scale: Number.NaN }, 2, center, center)).toEqual({
      scale: 2,
      offsetX: 0,
      offsetY: 0,
    });
  });
});

describe("wheelZoom", () => {
  const centre = { x: 500, y: 400 };
  const viewport = SIZE(1000, 800);
  const image = SIZE(2000, 2000);

  it("scrolling up zooms in", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(wheelZoom(state, -100, centre, centre, image, viewport).scale).toBeGreaterThan(
      1,
    );
  });

  it("scrolling down zooms out", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(wheelZoom(state, 100, centre, centre, image, viewport).scale).toBeLessThan(1);
  });

  it("a zero delta changes nothing", () => {
    const state: ZoomState = { scale: 1.25, offsetX: 3, offsetY: 4 };
    expect(wheelZoom(state, 0, { x: 410, y: 420 }, centre, image, viewport)).toEqual(
      state,
    );
  });

  it("anchors the pointer like zoomAtPoint when the anchor stays in bounds", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    const pointer = { x: 400, y: 400 };
    const next = wheelZoom(state, -100, pointer, centre, image, viewport);
    const qx = (pointer.x - centre.x) / state.scale;
    const qy = (pointer.y - centre.y) / state.scale;
    expect(centre.x + next.offsetX + qx * next.scale).toBeCloseTo(pointer.x);
    expect(centre.y + next.offsetY + qy * next.scale).toBeCloseTo(pointer.y);
  });

  it("stops at the zoom bounds for large deltas", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(wheelZoom(state, -10_000, centre, centre, image, viewport).scale).toBe(MAX_SCALE);
    expect(wheelZoom(state, 10_000, centre, centre, image, viewport).scale).toBe(MIN_SCALE);
  });

  it("scrolling up at the ceiling does not jump the scale down", () => {
    const state: ZoomState = { scale: MAX_SCALE, offsetX: 12, offsetY: -8 };
    const next = wheelZoom(state, -100, centre, centre, image, viewport);
    expect(next.scale).toBe(MAX_SCALE);
    expect(next.offsetX).toBe(state.offsetX);
    expect(next.offsetY).toBe(state.offsetY);
  });
});

describe("wheelZoom bounds", () => {
  const centre = { x: 500, y: 400 };
  const viewport = SIZE(1000, 800);

  /** The rendered image rectangle in screen coordinates, origin top-left. */
  const renderedRect = (state: ZoomState, natural: Size) => {
    const width = natural.width * state.scale;
    const height = natural.height * state.scale;
    const left = centre.x + state.offsetX - width / 2;
    const top = centre.y + state.offsetY - height / 2;
    return { left, top, right: left + width, bottom: top + height };
  };
  const intersectsStage = (rect: ReturnType<typeof renderedRect>): boolean =>
    rect.right > 0 &&
    rect.left < viewport.width &&
    rect.bottom > 0 &&
    rect.top < viewport.height;

  it.each([
    ["far to the right", { x: 990, y: 400 }],
    ["far below centre", { x: 500, y: 790 }],
    ["far bottom-right", { x: 990, y: 790 }],
  ])(
    "keeps a small image visible when wheel-zooming at a pointer %s",
    (_label, pointer) => {
      const natural = SIZE(100, 100);
      // The defect: 100 px at 1× zoomed to 4× with the pointer 490 px right
      // shifted the centred image 1,470 px off screen.
      const next = wheelZoom(
        { scale: 1, offsetX: 0, offsetY: 0 },
        -924,
        pointer,
        centre,
        natural,
        viewport,
      );
      expect(Number.isFinite(next.offsetX)).toBe(true);
      expect(Number.isFinite(next.offsetY)).toBe(true);
      expect(intersectsStage(renderedRect(next, natural))).toBe(true);
      // At ~4× a 100 px image still fits, so the pan rule re-centres it.
      expect(next.offsetX).toBe(0);
      expect(next.offsetY).toBe(0);
    },
  );

  it("keeps a stage-sized image visible when zooming out from a corner", () => {
    const natural = SIZE(1000, 800);
    const next = wheelZoom(
      { scale: 2, offsetX: 0, offsetY: 0 },
      100,
      { x: 990, y: 790 },
      centre,
      natural,
      viewport,
    );
    expect(Number.isFinite(next.offsetX)).toBe(true);
    expect(Number.isFinite(next.offsetY)).toBe(true);
    expect(intersectsStage(renderedRect(next, natural))).toBe(true);
  });

  it("pins the offset when the image or stage is unmeasurable", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(
      wheelZoom(state, -100, { x: 990, y: 790 }, centre, SIZE(0, 0), viewport),
    ).toEqual({ scale: expect.any(Number), offsetX: 0, offsetY: 0 });
    expect(
      wheelZoom(state, -100, { x: 990, y: 790 }, centre, SIZE(100, 100), SIZE(0, 0)),
    ).toEqual({ scale: expect.any(Number), offsetX: 0, offsetY: 0 });
  });

  it("snaps a sub-floor Fit to the wheel floor on the first user zoom", () => {
    const natural = SIZE(100_000, 100_000);
    const fit = fitScale(natural, viewport);
    expect(fit).toBeLessThan(MIN_SCALE);
    const next = wheelZoom({ scale: fit, offsetX: 0, offsetY: 0 }, -100, centre, centre, natural, viewport);
    // Fit itself is unbounded below; an explicit wheel step is user zoom and
    // takes the MIN_SCALE floor (documented in the module header).
    expect(next.scale).toBe(MIN_SCALE);
  });

  it("keeps a sub-floor Fit when the user scrolls down", () => {
    const natural = SIZE(100_000, 100_000);
    const fit = fitScale(natural, viewport);
    expect(fit).toBeLessThan(MIN_SCALE);
    const state: ZoomState = { scale: fit, offsetX: 0, offsetY: 0 };
    const next = wheelZoom(state, 100, centre, centre, natural, viewport);
    // A zoom-out request from Fit would clamp UP to MIN_SCALE, so scroll-down
    // must not move at all rather than jumping into a zoom-in.
    expect(next).toEqual(state);
  });
});

describe("clampPan", () => {
  const viewport = SIZE(1000, 800);

  it("pins offsets to zero while the image fits", () => {
    const state: ZoomState = { scale: 0.5, offsetX: 400, offsetY: -300 };
    expect(clampPan(state, SIZE(1000, 800), viewport)).toEqual({
      scale: 0.5,
      offsetX: 0,
      offsetY: 0,
    });
  });

  it("allows panning exactly to the image edge", () => {
    // 2000×800 at 1× in a 1000×800 stage: 500px of slack on each side.
    const state: ZoomState = { scale: 1, offsetX: 700, offsetY: 0 };
    const next = clampPan(state, SIZE(2000, 800), viewport);
    expect(next.offsetX).toBe(500);
    expect(next.offsetY).toBe(0);
  });

  it("clamps both axes for an image larger in both directions", () => {
    const state: ZoomState = { scale: 2, offsetX: -5000, offsetY: 5000 };
    const next = clampPan(state, SIZE(2000, 1000), viewport);
    // 4000×2000 at 2× → (4000-1000)/2 = 1500, (2000-800)/2 = 600.
    expect(next.offsetX).toBe(-1500);
    expect(next.offsetY).toBe(600);
  });

  it.each([
    ["zero natural size", SIZE(0, 0)],
    ["zero viewport size", SIZE(100, 100)],
  ])("pins offsets for %s", (_label, natural) => {
    const state: ZoomState = { scale: 2, offsetX: 10, offsetY: 20 };
    const vp = _label === "zero viewport size" ? SIZE(0, 0) : viewport;
    expect(clampPan(state, natural, vp)).toEqual({
      scale: 2,
      offsetX: 0,
      offsetY: 0,
    });
  });

  it("leaves a corrupt scale alone but still bounds the pan", () => {
    const state: ZoomState = { scale: Number.NaN, offsetX: 10, offsetY: 20 };
    const next = clampPan(state, SIZE(1000, 800), viewport);
    expect(Number.isNaN(next.scale)).toBe(true);
    expect(next.offsetX).toBe(0);
    expect(next.offsetY).toBe(0);
  });
});

describe("panBy", () => {
  const viewport = SIZE(1000, 800);

  it("moves by the pointer delta and clamps", () => {
    const state: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
    expect(panBy(state, 100, -50, SIZE(2000, 1600), viewport)).toEqual({
      scale: 1,
      offsetX: 100,
      offsetY: -50,
    });
    expect(panBy(state, 10_000, 10_000, SIZE(2000, 1600), viewport)).toEqual({
      scale: 1,
      offsetX: 500,
      offsetY: 400,
    });
  });
});
