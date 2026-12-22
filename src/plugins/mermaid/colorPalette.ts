/**
 * Mermaid Color Palette & Contrast Helpers
 *
 * Derives an opaque, WCAG-checked diagram palette from VMark's live CSS
 * tokens (or fixed export palettes), matching Mochie's calm visual hierarchy:
 *   - node / nodeText / nodeBorder: subtle accent-tinted node cards
 *   - label: opaque canvas fill masking lines under plain edge annotations
 *   - labelSoft: secondary surface for clusters, mindmaps, and Gantt bands
 *   - line / border: calm stroke weights without harsh heavy borders
 *   - critical / criticalText: tinted caution surface for Gantt milestones
 *
 * All translucent tokens (such as `--accent-bg`) are composited over the
 * active canvas color so edges routed behind nodes never bleed through.
 *
 * @coordinates-with themeConfig.ts — consumes MermaidPalette for themeVariables & themeCSS
 * @coordinates-with svgPostProcess.ts — consumes geometry constants & label paint
 * @module plugins/mermaid/colorPalette
 */

import type { DiagramThemeTokens } from "@/plugins/shared/diagramThemeTokens";

export type RGB = readonly [number, number, number];
export type RGBA = readonly [number, number, number, number];

export interface MermaidPalette {
  isDark: boolean;
  /** Primary node fill (opaque accent wash over canvas). */
  node: string;
  /** Primary node label text (>= 4.5:1 on node). */
  nodeText: string;
  /** Primary node & actor border. */
  nodeBorder: string;
  /** Edge paths and arrowhead stroke. */
  line: string;
  /** Calm structural border for clusters, actor lines, grids, and dividers. */
  border: string;
  /** Canvas / plain edge-label mask / decision diamond fill. */
  label: string;
  /** Edge-label, sequence message, Gantt axis, and journey text. */
  labelText: string;
  /** Secondary surface for clusters, mindmap nodes, alternating Gantt sections. */
  labelSoft: string;
  /** Gantt critical task fill (opaque caution wash over canvas). */
  critical: string;
  /** Gantt critical task text and today marker (>= 4.5:1 on critical). */
  criticalText: string;
  /** Diagram sans-serif font stack. */
  fontFamily: string;
  /** Geometry tokens matching Mochie's crisp card & chevron proportions. */
  nodeRadius: number;
  labelRadius: number;
  stroke: number;
  dash: number;
  inset: number;
  labelPadY: number;
  padding: number;
  gap: number;
  actorGap: number;
  margin: number;
  boxMargin: number;
  wrap: number;
  tracking: string;
  weightMedium: string;
  weightSemibold: string;
}

const GEOMETRY = {
  nodeRadius: 12,
  labelRadius: 8,
  stroke: 1.25,
  dash: 3,
  inset: 8,
  labelPadY: 4,
  padding: 16,
  gap: 40,
  actorGap: 48,
  margin: 20,
  boxMargin: 10,
  wrap: 180,
  tracking: "-0.005em",
  weightMedium: "500",
  weightSemibold: "600",
} as const;

const NAMED_COLORS: Readonly<Record<string, RGBA>> = {
  white: [255, 255, 255, 1],
  black: [0, 0, 0, 1],
  transparent: [0, 0, 0, 0],
};

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, or basic keywords. */
export function parseRgba(raw: string): RGBA | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (NAMED_COLORS[trimmed]) return NAMED_COLORS[trimmed];

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(trimmed);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }

  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(trimmed);
  if (rgb) {
    const a = rgb[4] !== undefined ? Math.max(0, Math.min(1, Number(rgb[4]))) : 1;
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a];
  }

  return null;
}

export function compositeOver(fg: RGBA, bg: RGB): RGB {
  const a = Math.max(0, Math.min(1, fg[3]));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

export function toHex(rgb: RGB): string {
  const [r, g, b] = rgb;
  return (
    "#" +
    [r, g, b].map((c) => clampByte(c).toString(16).padStart(2, "0")).join("")
  );
}

function channelToLinear(c: number): number {
  const s = Math.max(0, Math.min(1, c / 255));
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb: RGB): number {
  return (
    0.2126 * channelToLinear(rgb[0]) +
    0.7152 * channelToLinear(rgb[1]) +
    0.0722 * channelToLinear(rgb[2])
  );
}

export function contrastRatio(a: RGB, b: RGB): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] * (1 - t) + b[0] * t,
    a[1] * (1 - t) + b[1] * t,
    a[2] * (1 - t) + b[2] * t,
  ];
}

/**
 * Return `fg` unchanged when it already clears `minRatio` on `bg`; otherwise
 * nudge it in small steps toward black (light bg) or white (dark bg) until it
 * passes, keeping the original hue intact.
 */
export function ensureContrast(fg: RGB, bg: RGB, minRatio: number): string {
  if (contrastRatio(fg, bg) >= minRatio) return toHex(fg);
  const target: RGB = relativeLuminance(bg) < 0.45 ? [255, 255, 255] : [0, 0, 0];
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixRgb(fg, target, step / 20);
    if (contrastRatio(candidate, bg) >= minRatio) return toHex(candidate);
  }
  return toHex(target);
}

function resolveRgb(raw: string, fallback: RGB): RGB {
  const parsed = parseRgba(raw);
  if (!parsed) return fallback;
  return [parsed[0], parsed[1], parsed[2]];
}

function resolveOverlayHex(raw: string, base: RGB, fallbackAlpha: number): string {
  const parsed = parseRgba(raw);
  if (!parsed) return toHex(base);
  const alpha = parsed[3] < 1 ? parsed[3] : fallbackAlpha;
  return toHex(compositeOver([parsed[0], parsed[1], parsed[2], alpha], base));
}

/** Build the live Mochie-style Mermaid palette from VMark design tokens. */
export function resolveMermaidPalette(tokens: DiagramThemeTokens): MermaidPalette {
  const bgFallback: RGB = tokens.isDark ? [35, 38, 43] : [238, 237, 237];
  const fgFallback: RGB = tokens.isDark ? [214, 217, 222] : [26, 26, 26];
  const bg = resolveRgb(tokens.bgColor, bgFallback);
  const bgSec = resolveRgb(tokens.bgSecondary, tokens.isDark ? [46, 50, 58] : [222, 221, 221]);
  const text = resolveRgb(tokens.textColor, fgFallback);
  const textSec = resolveRgb(tokens.textSecondary, tokens.isDark ? [162, 168, 173] : [94, 94, 94]);
  const accent = resolveRgb(tokens.accentPrimary, tokens.isDark ? [97, 171, 255] : [0, 92, 185]);
  const caution = resolveRgb(tokens.alertCaution, tokens.isDark ? [250, 133, 128] : [184, 30, 41]);

  const baseNodeHex = resolveOverlayHex(tokens.accentBg, bg, tokens.isDark ? 0.14 : 0.1);
  let nodeRgb: RGB = resolveRgb(baseNodeHex, bg);
  // Keep nodes visibly separated from cluster backgrounds (`labelSoft`) on
  // tinted themes (e.g., mint/sepia) where accent wash and secondary surface
  // share the same hue and luminance.
  if (contrastRatio(nodeRgb, bgSec) < 1.15) {
    const liftTarget: RGB = tokens.isDark
      ? compositeOver([accent[0], accent[1], accent[2], 0.24], bg)
      : [255, 255, 255];
    for (let step = 1; step <= 10; step += 1) {
      const candidate = mixRgb(nodeRgb, liftTarget, step * 0.08);
      if (contrastRatio(candidate, bgSec) >= 1.15) {
        nodeRgb = candidate;
        break;
      }
      if (step === 10) nodeRgb = candidate;
    }
  }
  const node = toHex(nodeRgb);
  const nodeBorder = toHex(compositeOver([accent[0], accent[1], accent[2], tokens.isDark ? 0.34 : 0.28], bg));
  const border = toHex(compositeOver([text[0], text[1], text[2], tokens.isDark ? 0.22 : 0.16], bg));
  const criticalRgb = compositeOver([caution[0], caution[1], caution[2], tokens.isDark ? 0.2 : 0.12], bg);

  return {
    isDark: tokens.isDark,
    node,
    nodeText: ensureContrast(accent, nodeRgb, 4.5),
    nodeBorder,
    line: ensureContrast(textSec, bg, 3.0),
    border,
    label: toHex(bg),
    labelText: ensureContrast(text, bg, 4.5),
    labelSoft: toHex(bgSec),
    critical: toHex(criticalRgb),
    criticalText: ensureContrast(caution, criticalRgb, 4.5),
    fontFamily: tokens.fontSans,
    ...GEOMETRY,
  };
}

/**
 * Fixed light/dark palette for PNG export (independent of active app theme).
 * Shares Mochie geometry and hierarchy so exported PNGs match on-screen style.
 */
export function resolveExportPalette(
  theme: "light" | "dark",
  fontFamily: string,
): MermaidPalette {
  const isDark = theme === "dark";
  const bg: RGB = isDark ? [17, 24, 39] : [255, 255, 255];
  const bgSec: RGB = isDark ? [31, 41, 55] : [245, 245, 245];
  const text: RGB = isDark ? [243, 244, 246] : [26, 26, 26];
  const textSec: RGB = isDark ? [156, 163, 175] : [107, 114, 128];
  const accent: RGB = isDark ? [96, 165, 250] : [0, 102, 204];
  const caution: RGB = isDark ? [248, 113, 113] : [201, 33, 45];
  const nodeRgb = compositeOver([accent[0], accent[1], accent[2], isDark ? 0.18 : 0.1], bg);
  const criticalRgb = compositeOver([caution[0], caution[1], caution[2], isDark ? 0.2 : 0.12], bg);

  return {
    isDark,
    node: toHex(nodeRgb),
    nodeText: ensureContrast(accent, nodeRgb, 4.5),
    nodeBorder: toHex(compositeOver([accent[0], accent[1], accent[2], isDark ? 0.36 : 0.28], bg)),
    line: ensureContrast(textSec, bg, 3.0),
    border: toHex(compositeOver([text[0], text[1], text[2], isDark ? 0.22 : 0.16], bg)),
    label: toHex(bg),
    labelText: ensureContrast(text, bg, 4.5),
    labelSoft: toHex(bgSec),
    critical: toHex(criticalRgb),
    criticalText: ensureContrast(caution, criticalRgb, 4.5),
    fontFamily,
    ...GEOMETRY,
  };
}
