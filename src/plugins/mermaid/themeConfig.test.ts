// @vitest-environment node
/**
 * Tests for the Mochie-aligned Mermaid theme configuration builder.
 */

import { describe, it, expect } from "vitest";
import type { DiagramThemeTokens } from "@/plugins/shared/diagramThemeTokens";
import { resolveMermaidPalette } from "./colorPalette";
import {
  buildExportMermaidConfig,
  buildMermaidRenderOptions,
  buildMermaidThemeCSS,
  buildMermaidThemeVariables,
  detectMermaidFamily,
  exportThemeVariables,
} from "./themeConfig";

const lightTokens: DiagramThemeTokens = {
  bgColor: "#eeeded",
  bgSecondary: "#dedddd",
  bgTertiary: "#d9d8d8",
  textColor: "#1a1a1a",
  textSecondary: "#5e5e5e",
  borderColor: "#d5d4d4",
  controlBorder: "#7e7d7d",
  accentPrimary: "#005cb9",
  accentBg: "rgba(0, 102, 204, 0.1)",
  errorColor: "#b81e29",
  errorBg: "#ffebe9",
  mdCharColor: "#777777",
  alertNote: "#085bbe",
  alertTip: "#166d2f",
  alertImportant: "#6f44bf",
  alertWarning: "#815600",
  alertCaution: "#b81e29",
  fontSans: "system-ui, sans-serif",
  fontMono: "ui-monospace, monospace",
  isDark: false,
};

const nightTokens: DiagramThemeTokens = {
  ...lightTokens,
  bgColor: "#23262b",
  bgSecondary: "#2e323a",
  bgTertiary: "#383d46",
  textColor: "#d6d9de",
  textSecondary: "#a2a8ad",
  borderColor: "#3a3f46",
  controlBorder: "#777b81",
  accentPrimary: "#61abff",
  accentBg: "rgba(90, 168, 255, 0.12)",
  alertCaution: "#fa8580",
  mdCharColor: "#7aa874",
  isDark: true,
};

describe("detectMermaidFamily", () => {
  it("extracts diagram family after frontmatter, directives, and comments", () => {
    expect(detectMermaidFamily("flowchart LR\n  A --> B")).toBe("flowchart");
    expect(detectMermaidFamily("flowchart-v2 LR\n  A --> B")).toBe("flowchart");
    expect(detectMermaidFamily("flowchart-elk LR\n  A --> B")).toBe("flowchart");
    expect(detectMermaidFamily("  %% comment\nsequenceDiagram\n  A->>B: hi")).toBe("sequencediagram");
    expect(
      detectMermaidFamily("---\ntitle: Demo\n---\n%%{init: {'theme': 'dark'}}%%\nstateDiagram-v2\n  [*] --> A"),
    ).toBe("statediagram-v2");
    expect(detectMermaidFamily("   ")).toBe("");
  });
});

describe("buildMermaidThemeVariables", () => {
  it("maps design tokens onto opaque Mochie-aligned base-theme variables", () => {
    const palette = resolveMermaidPalette(lightTokens);
    const vars = buildMermaidThemeVariables(lightTokens, 14);
    expect(vars.background).toBe(palette.label);
    expect(vars.primaryColor).toBe(palette.node);
    expect(vars.mainBkg).toBe(palette.node);
    expect(vars.primaryTextColor).toBe(palette.nodeText);
    expect(vars.primaryBorderColor).toBe(palette.nodeBorder);
    expect(vars.lineColor).toBe(palette.line);
    expect(vars.secondaryTextColor).toBe("#5e5e5e");
    expect(vars.clusterBkg).toBe(palette.labelSoft);
    expect(vars.clusterBorder).toBe(palette.border);
    expect(vars.actorBkg).toBe(palette.node);
    expect(vars.noteBkgColor).toBe(palette.labelSoft);
    expect(vars.noteBorderColor).toBe(palette.nodeBorder);
    expect(vars.gridColor).toBe(palette.border);
    expect(vars.edgeLabelBackground).toBe(palette.label);
    expect(vars.fontFamily).toBe("system-ui, sans-serif");
    expect(vars.fontSize).toBe("14px");
    expect(vars.darkMode).toBe(false);
  });

  it("derives darkMode and dark palette from tokens, not a special case", () => {
    const palette = resolveMermaidPalette(nightTokens);
    const vars = buildMermaidThemeVariables(nightTokens, 16);
    expect(vars.darkMode).toBe(true);
    expect(vars.background).toBe("#23262b");
    expect(vars.primaryColor).toBe(palette.node);
    expect(vars.primaryTextColor).toBe(palette.nodeText);
    expect(vars.lineColor).toBe(palette.line);
    expect(vars.fontSize).toBe("16px");
  });

  it("produces a tinted mid-theme (sepia) palette straight from its tokens", () => {
    const sepia: DiagramThemeTokens = {
      ...lightTokens,
      bgColor: "#f9f0db",
      bgSecondary: "#ebdfc2",
      textColor: "#5c4b37",
      accentPrimary: "#8b4513",
      accentBg: "rgba(139, 69, 19, 0.1)",
    };
    const vars = buildMermaidThemeVariables(sepia, 14);
    expect(vars.background).toBe("#f9f0db");
    expect(vars.clusterBkg).toBe("#ebdfc2");
    expect(vars.primaryTextColor).toBe("#8b4513");
    // Node lifts gently toward white so it separates from sepia's warm cluster.
    expect(vars.primaryColor).toBe("#f6eee2");
    expect(vars.darkMode).toBe(false);
  });
});

describe("buildMermaidThemeCSS", () => {
  const palette = resolveMermaidPalette(lightTokens);

  it("emits low-specificity node fills, decision dashes, and edge-label masks for flowcharts and aliases", () => {
    for (const family of ["flowchart", "flowchart-v2", "flowchart-elk"]) {
      const css = buildMermaidThemeCSS(family, palette, 14);
      expect(css).toContain(":where(.label-container)");
      expect(css).toContain(".vmark-decision");
      expect(css).toContain(".edgeLabel .labelBkg");
      expect(css).toContain(".edgePaths .flowchart-link");
      expect(css).toContain("stroke-linecap:round");
    }
  });

  it("emits family-specific CSS for sequence, mindmap, gantt, and journey", () => {
    expect(buildMermaidThemeCSS("sequencediagram", palette, 14)).toContain(".sequenceNumber");
    expect(buildMermaidThemeCSS("sequencediagram", palette, 14)).toContain(".actor-line");
    expect(buildMermaidThemeCSS("mindmap", palette, 14)).toContain(".node.mindmap-node");
    expect(buildMermaidThemeCSS("gantt", palette, 14)).toContain("rect.task.activeCrit3");
    expect(buildMermaidThemeCSS("journey", palette, 14)).toContain("rect.journey-section");
    expect(buildMermaidThemeCSS("pie", palette, 14)).toBe("");
  });
});

describe("buildMermaidRenderOptions", () => {
  const palette = resolveMermaidPalette(lightTokens);

  it("uses rounded flowchart edges and sets htmlLabels false only in strict mode", () => {
    const normal = buildMermaidRenderOptions(palette, 14, false);
    expect(normal.flowchart.curve).toBe("rounded");
    expect("htmlLabels" in normal.flowchart).toBe(false);
    expect(normal.journey.textPlacement).toBe("tspan");

    const strict = buildMermaidRenderOptions(palette, 14, true);
    expect((strict.flowchart as { htmlLabels?: boolean }).htmlLabels).toBe(false);
  });
});

describe("exportThemeVariables & buildExportMermaidConfig", () => {
  it("keeps only the fixed secondaryTextColor override for PNG export", () => {
    expect(exportThemeVariables.light).toEqual({ secondaryTextColor: "#4b5563" });
    expect(exportThemeVariables.dark).toEqual({ secondaryTextColor: "#d1d5db" });
  });

  it("builds Mochie-aligned export themeCSS and fontSize", () => {
    const cfg = buildExportMermaidConfig("dark", "system-ui, sans-serif", 15, "flowchart");
    expect(cfg.themeVariables.fontSize).toBe("15px");
    expect(cfg.themeVariables.darkMode).toBe(true);
    expect(cfg.themeCSS).toContain(".vmark-decision");
  });
});
