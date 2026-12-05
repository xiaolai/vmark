/**
 * Image zoom/pan math — pure geometry for the read-only image viewer.
 *
 * Purpose: one owner for the arithmetic behind presets, wheel zoom, pointer
 * anchoring and drag bounds, so the viewer component stays a thin React shell
 * and every edge case is testable without a DOM.
 *
 * Model: the image is laid out at its natural pixel size, centred in the stage,
 * and transformed with `translate(offsetX, offsetY) scale(scale)` around its
 * centre. A document point `q` therefore lands on screen at
 * `centre + offset + q * scale`.
 *
 * Key decisions:
 *   - `fitScale` never upscales (fit of a small image is 100%), which is what a
 *     screenshot reader expects: "fit" makes the whole image visible, it does
 *     not blow a favicon up to fill the window.
 *   - Fit is also unbounded BELOW by `MIN_SCALE`: it uses the scale the stage
 *     actually requires, so a 100,000 px image in a 1,000 × 800 stage renders
 *     at 0.008 instead of clipping at 1%. `MIN_SCALE`/`MAX_SCALE` bound wheel
 *     and explicit presets — user zoom — not Fit.
 *   - The first wheel step from a sub-floor Fit is user zoom: scrolling UP
 *     snaps to `MIN_SCALE` and continues from there, while scrolling DOWN
 *     leaves the state untouched — a zoom-out request below the floor would
 *     otherwise be clamped up and read as a zoom-in. Fit itself is never
 *     silently changed; it stays sub-floor until the user zooms in.
 *   - Pointer-anchored zoom works in screen coordinates, so the same formula
 *     serves wheel zoom at any corner. The offset is then clamped by the same
 *     rule as drag pan: an image that fits is centred, and a zoomed one stops
 *     when an edge meets the stage edge. Without that, an off-centre wheel
 *     zoom could push the whole image off screen.
 *   - Non-finite scales fall back to 1; a corrupt scale must never divide by
 *     zero and lose the image off screen.
 *   - Pan is clamped so the scaled image cannot move past its own edges: an
 *     image that fits cannot be dragged away, and a zoomed one stops when its
 *     edge meets the stage edge.
 *
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx — sole consumer
 * @module utils/imageZoom
 */

export interface Size {
  width: number;
  height: number;
}

/** Screen-space offset from the stage centre, plus a uniform scale. */
export interface ZoomState {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** The viewer's zoom shortcuts. */
export type ZoomPreset = "fit" | "100" | "200" | "400";

/** Floor for wheel and explicit presets. Fit may go below it. */
export const MIN_SCALE = 0.01;
/** Upper bound: 400% is the largest preset; wheel zoom may go a little past. */
export const MAX_SCALE = 8;

/** Wheel sensitivity: `exp(-deltaY * 0.0015)` ≈ 1.16× per 100px of travel. */
const WHEEL_ZOOM_SENSITIVITY = 0.0015;

export const ZOOM_PRESETS: readonly ZoomPreset[] = ["100", "200", "400", "fit"];

const PRESET_SCALES: Record<Exclude<ZoomPreset, "fit">, number> = {
  "100": 1,
  "200": 2,
  "400": 4,
};

/** Clamp a requested scale into the viewer's bounds. */
export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * The scale at which the whole image is visible in the stage.
 *
 * Deliberately not passed through `clampScale`: Fit answers "what does the
 * stage require", so an enormous image may go below `MIN_SCALE`. Returns 1 for
 * unmeasurable inputs (zero/negative or infinite dimensions, a stage that has
 * not laid out yet) — the image stays at natural size rather than collapsing
 * to nothing.
 */
export function fitScale(natural: Size, viewport: Size): number {
  if (
    natural.width <= 0 ||
    natural.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return 1;
  }
  const scale = Math.min(
    viewport.width / natural.width,
    viewport.height / natural.height,
    1,
  );
  // An infinite natural dimension yields 0; never hand back a scale that
  // makes the image invisible.
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** The scale a preset resolves to; Fit depends on the current stage size. */
export function presetScale(
  preset: ZoomPreset,
  natural: Size,
  viewport: Size,
): number {
  if (preset === "fit") return fitScale(natural, viewport);
  return PRESET_SCALES[preset];
}

/**
 * Zoom to `nextScale` while keeping the document point under `pointer` fixed.
 *
 * `pointer` and `centre` are screen coordinates (usually `clientX/clientY`).
 * If the current scale is unusable, the image is re-centred at the new scale
 * instead of propagating `Infinity`/`NaN` into the transform.
 */
export function zoomAtPoint(
  current: ZoomState,
  nextScale: number,
  pointer: { x: number; y: number },
  centre: { x: number; y: number },
): ZoomState {
  const scale = clampScale(nextScale);
  if (!Number.isFinite(current.scale) || current.scale <= 0) {
    return { scale, offsetX: 0, offsetY: 0 };
  }
  const ratio = scale / current.scale;
  const dx = pointer.x - centre.x;
  const dy = pointer.y - centre.y;
  return {
    scale,
    offsetX: dx - (dx - current.offsetX) * ratio,
    offsetY: dy - (dy - current.offsetY) * ratio,
  };
}

/**
 * Continuous wheel zoom with the same pointer anchor, then pan-clamped.
 *
 * Clamping only changes the result when pointer anchoring would leave the
 * image invisible: an in-bounds anchor keeps its exact formula, an image that
 * fits is re-centred, and a zoomed one stops at the stage edge — the same
 * rule `panBy` applies.
 */
export function wheelZoom(
  current: ZoomState,
  deltaY: number,
  pointer: { x: number; y: number },
  centre: { x: number; y: number },
  natural: Size,
  viewport: Size,
): ZoomState {
  if (!Number.isFinite(deltaY) || deltaY === 0) return current;
  const factor = Math.exp(-deltaY * WHEEL_ZOOM_SENSITIVITY);
  const requested = current.scale * factor;
  // A sub-floor Fit (an enormous image) sits below the wheel floor. Scrolling
  // DOWN asks for an even smaller scale; `clampScale` would raise that request
  // to MIN_SCALE, turning a zoom-out into a zoom-in. Stay on Fit instead.
  // Scrolling UP is user zoom and still snaps to the floor.
  if (current.scale > 0 && current.scale < MIN_SCALE && requested < current.scale) {
    return current;
  }
  return clampPan(
    zoomAtPoint(current, requested, pointer, centre),
    natural,
    viewport,
  );
}

/**
 * Keep the scaled image overlapping the stage: each axis may drift by at most
 * the slack the scaled image has over the stage, and no more.
 */
export function clampPan(
  state: ZoomState,
  natural: Size,
  viewport: Size,
): ZoomState {
  const scaledWidth = natural.width * state.scale;
  const scaledHeight = natural.height * state.scale;
  const maxX =
    Number.isFinite(scaledWidth) && viewport.width > 0
      ? Math.max(0, (scaledWidth - viewport.width) / 2)
      : 0;
  const maxY =
    Number.isFinite(scaledHeight) && viewport.height > 0
      ? Math.max(0, (scaledHeight - viewport.height) / 2)
      : 0;
  const clampAxis = (value: number, max: number): number =>
    // `max === 0` must pin to +0, not preserve a negative zero.
    max === 0 ? 0 : Math.min(max, Math.max(-max, value));
  return {
    scale: state.scale,
    offsetX: clampAxis(state.offsetX, maxX),
    offsetY: clampAxis(state.offsetY, maxY),
  };
}

/** Drag-pan by a pointer delta, clamped to the image bounds. */
export function panBy(
  state: ZoomState,
  dx: number,
  dy: number,
  natural: Size,
  viewport: Size,
): ZoomState {
  return clampPan(
    {
      scale: state.scale,
      offsetX: state.offsetX + dx,
      offsetY: state.offsetY + dy,
    },
    natural,
    viewport,
  );
}
