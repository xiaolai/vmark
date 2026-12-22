// @vitest-environment node
/**
 * Tests for Mermaid color palette derivation and WCAG AA contrast guarantees
 * across every shipped VMark theme.
 */

import { describe, it, expect } from "vitest";
import { themes } from "@/theme/themes";
import type { DiagramThemeTokens } from "@/plugins/shared/diagramThemeTokens";
import {
  contrastRatio,
  ensureContrast,
  parseRgba,
  resolveExportPalette,
  resolveMermaidPalette,
} from "./colorPalette";

function themeToDiagramTokens(t: (typeof themes)[keyof typeof themes]): DiagramThemeTokens {
  return {
    bgColor: t.color.bg.primary,
    bgSecondary: t.color.bg.secondary,
    bgTertiary: t.color.bg.tertiary,
    textColor: t.color.text.primary,
    textSecondary: t.color.text.secondary,
    borderColor: t.color.border,
    controlBorder: t.color.controlBorder,
    accentPrimary: t.color.accent.primary,
    accentBg: t.color.accent.bg,
    errorColor: t.color.semantic.error,
    errorBg: t.color.semantic.errorBg,
    mdCharColor: t.color.legacy?.mdChar ?? "#777777",
    alertNote: t.color.alert.note,
    alertTip: t.color.alert.tip,
    alertImportant: t.color.alert.important,
    alertWarning: t.color.alert.warning,
    alertCaution: t.color.alert.caution,
    fontSans: t.font.sans,
    fontMono: t.font.mono,
    isDark: t.isDark,
  };
}

function rgbOf(hex: string): readonly [number, number, number] {
  const parsed = parseRgba(hex);
  if (!parsed) throw new Error(`Expected valid color, got: ${hex}`);
  return [parsed[0], parsed[1], parsed[2]];
}

describe("parseRgba", () => {
  it("parses short/long hex, alpha hex, legacy and CSS Color 4 rgb/rgba, and keywords", () => {
    expect(parseRgba("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseRgba("#0066cc")).toEqual([0, 102, 204, 1]);
    expect(parseRgba("#0066cc80")?.[3]).toBeCloseTo(128 / 255, 3);
    expect(parseRgba("rgba(10, 20, 30, 0.25)")).toEqual([10, 20, 30, 0.25]);
    expect(parseRgba("rgb(10 20 30 / 0.25)")).toEqual([10, 20, 30, 0.25]);
    expect(parseRgba("rgb(10 20 30 / 50%)")).toEqual([10, 20, 30, 0.5]);
    expect(parseRgba("white")).toEqual([255, 255, 255, 1]);
    expect(parseRgba("not-a-color")).toBeNull();
  });

  it("composites CSS Color 4 translucent tokens over the canvas in resolveMermaidPalette", () => {
    const base = themeToDiagramTokens(Object.values(themes)[0]);
    const palette = resolveMermaidPalette({
      ...base,
      bgColor: "rgb(255 255 255 / 1)",
      bgSecondary: "rgb(0 0 0 / 10%)",
      accentBg: "rgb(0 102 204 / 20%)",
    });
    expect(palette.label).toBe("#ffffff");
    expect(palette.labelSoft).toBe("#e6e6e6");
  });
});

describe("ensureContrast", () => {
  it("keeps passing colors untouched and nudges failing colors to threshold", () => {
    expect(ensureContrast([0, 0, 0], [255, 255, 255], 4.5)).toBe("#000000");
    const fixedLight = ensureContrast([180, 180, 180], [255, 255, 255], 4.5);
    expect(contrastRatio(rgbOf(fixedLight), [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
    const fixedDark = ensureContrast([100, 100, 100], [16, 20, 24], 4.5);
    expect(contrastRatio(rgbOf(fixedDark), [16, 20, 24])).toBeGreaterThanOrEqual(4.5);
  });
});

describe("resolveMermaidPalette across all VMark themes", () => {
  it.each(Object.entries(themes))(
    "derives opaque, WCAG-compliant colors for %s",
    (_id, theme) => {
      const palette = resolveMermaidPalette(themeToDiagramTokens(theme));

      // All surface colors are opaque hex so edges behind nodes never bleed.
      for (const hex of [
        palette.node,
        palette.nodeBorder,
        palette.border,
        palette.label,
        palette.labelSoft,
        palette.critical,
      ]) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      }

      // Text contrast >= 4.5:1 (WCAG AA)
      expect(contrastRatio(rgbOf(palette.nodeText), rgbOf(palette.node))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(rgbOf(palette.labelText), rgbOf(palette.label))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(rgbOf(palette.labelText), rgbOf(palette.labelSoft))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(rgbOf(palette.criticalText), rgbOf(palette.critical))).toBeGreaterThanOrEqual(4.5);
      // Node surfaces visibly lift off cluster backgrounds (including mint/sepia).
      expect(contrastRatio(rgbOf(palette.node), rgbOf(palette.labelSoft))).toBeGreaterThanOrEqual(1.12);
      // Non-text stroke contrast >= 3.0:1
      expect(contrastRatio(rgbOf(palette.line), rgbOf(palette.label))).toBeGreaterThanOrEqual(3.0);
      expect(palette.isDark).toBe(theme.isDark);
    },
  );
});

describe("resolveExportPalette", () => {
  it.each(["light", "dark"] as const)("clears WCAG AA for %s export mode", (mode) => {
    const palette = resolveExportPalette(mode, "system-ui, sans-serif");
    expect(contrastRatio(rgbOf(palette.nodeText), rgbOf(palette.node))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgbOf(palette.labelText), rgbOf(palette.label))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgbOf(palette.criticalText), rgbOf(palette.critical))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgbOf(palette.line), rgbOf(palette.label))).toBeGreaterThanOrEqual(3.0);
  });
});
