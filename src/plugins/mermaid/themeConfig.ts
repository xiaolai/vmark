/**
 * Mermaid Theme Configuration
 *
 * Maps VMark design tokens onto Mermaid's "base" theme using Mochie's calm
 * diagram palette, typography, annotation masks, and family-specific CSS
 * overrides so every VMark theme (white, paper, mint, sepia, night, solarized,
 * and future themes) renders cohesive, WCAG-checked diagrams.
 *
 * Keeps the fixed light/dark palettes for PNG export (exports are
 * intentionally independent of the exporting user's active theme) while
 * sharing Mochie's typography, rounded geometry, and arrow hierarchy.
 *
 * @coordinates-with colorPalette.ts — resolves opaque WCAG-checked palettes
 * @coordinates-with plugin.ts — initialize() consumes variables, CSS, & options
 * @coordinates-with svgPostProcess.ts — pairs with .vmark-decision & edge masks
 * @coordinates-with shared/diagramThemeTokens.ts — live token source
 * @module plugins/mermaid/themeConfig
 */

import type { DiagramThemeTokens } from "@/plugins/shared/diagramThemeTokens";
import {
  resolveExportPalette,
  resolveMermaidPalette,
  type MermaidPalette,
} from "./colorPalette";

export type MermaidThemeVariables = Record<string, string | boolean>;

const EDGE_LABEL_FAMILIES = new Set([
  "flowchart",
  "graph",
  "statediagram-v2",
  "classdiagram",
  "classdiagram-v2",
  "erdiagram",
]);

/**
 * Detect the lowercase Mermaid diagram family keyword from source text,
 * skipping leading YAML frontmatter (`--- ... ---`) and `%%` comments/directives.
 */
export function detectMermaidFamily(content: string): string {
  let clean = content.replace(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*---[ \t]*(?:\r?\n|$)/, "");
  clean = clean.replace(/%%\{[\s\S]*?\}%%/g, "");
  const match = /^(?:%%[^\n]*\n|\s)*([a-zA-Z0-9-]+)/.exec(clean);
  return match?.[1]?.toLowerCase() ?? "";
}

function buildVariablesFromPalette(
  palette: MermaidPalette,
  fontSize: number,
  secondaryTextColor: string,
): MermaidThemeVariables {
  return {
    darkMode: palette.isDark,
    background: palette.label,
    // Node fills (opaque accent wash over canvas)
    primaryColor: palette.node,
    mainBkg: palette.node,
    secondaryColor: palette.labelSoft,
    tertiaryColor: palette.label,
    // Subgraph / cluster fills
    clusterBkg: palette.labelSoft,
    clusterBorder: palette.border,
    // Borders and lines
    primaryBorderColor: palette.nodeBorder,
    nodeBorder: palette.nodeBorder,
    lineColor: palette.line,
    // Text
    primaryTextColor: palette.nodeText,
    textColor: palette.labelText,
    titleColor: palette.labelText,
    secondaryTextColor,
    // Sequence diagrams
    actorBkg: palette.node,
    actorBorder: palette.nodeBorder,
    actorTextColor: palette.nodeText,
    actorLineColor: palette.border,
    signalColor: palette.line,
    signalTextColor: palette.labelText,
    // Notes — subtle surface with theme accent-tinted border
    noteBkgColor: palette.labelSoft,
    noteTextColor: palette.labelText,
    noteBorderColor: palette.nodeBorder,
    // Grids (gantt, xychart)
    gridColor: palette.border,
    edgeLabelBackground: palette.label,
    fontFamily: palette.fontFamily,
    fontSize: `${fontSize}px`,
  };
}

/** Build Mermaid "base" theme variables from live VMark design tokens. */
export function buildMermaidThemeVariables(
  tokens: DiagramThemeTokens,
  fontSize: number,
): MermaidThemeVariables {
  const palette = resolveMermaidPalette(tokens);
  return buildVariablesFromPalette(palette, fontSize, tokens.textSecondary);
}

function compactFontPx(fontSize: number): string {
  return `${Math.max(11, Math.round(fontSize * 0.875))}px`;
}

function cleanPresentationCSS(palette: MermaidPalette, fontSize: number): string {
  const { node, nodeText, nodeBorder, line, label, labelSoft, border, stroke, dash, weightSemibold } = palette;
  const font = `${fontSize}px`;
  return `
    .node :where(text, tspan) { font-size:${font}; font-weight:${weightSemibold}; fill:${nodeText}; }
    .node :where(.label) { color:${nodeText}; }
    .node :where(.nodeLabel, .nodeLabel p, .nodeLabel span) { font-size:${font}; font-weight:${weightSemibold}; }
    .node :where(.label-container) { fill:${node}; stroke:${nodeBorder}; stroke-width:${stroke}px; }
    .node .vmark-decision { fill:${label}; stroke:${nodeBorder}; stroke-width:${stroke}px; stroke-dasharray:${dash},${dash}; }
    .cluster :where(rect) { fill:${labelSoft}; stroke:${border}; stroke-width:${stroke}px; }
    .cluster-label text, .cluster-label tspan { font-size:${compactFontPx(fontSize)}; font-weight:${weightSemibold}; fill:${palette.labelText}; }
    .cluster-label .nodeLabel, .cluster-label .nodeLabel p, .cluster-label .nodeLabel span { font-size:${compactFontPx(fontSize)}; font-weight:${weightSemibold}; color:${palette.labelText}; }
    .edgePaths .flowchart-link { stroke:${line}; stroke-linecap:round; stroke-linejoin:round; }
    .edgePaths .edge-thickness-normal { stroke-width:${stroke}px; }
    .marker .arrowMarkerPath { stroke:${line}; }
  `;
}

function annotationPresentationCSS(palette: MermaidPalette, fontSize: number): string {
  const compact = compactFontPx(fontSize);
  const { label, labelText, stroke, inset, labelPadY, labelRadius, weightMedium, tracking } = palette;
  return `
    .edgeLabel text, .edgeLabel tspan { font-size:${compact}; font-weight:${weightMedium}; letter-spacing:${tracking}; fill:${labelText}; }
    .edgeLabel .label rect { opacity:1; fill:${label}; stroke:none; stroke-width:${stroke}px; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { font-size:${compact}; font-weight:${weightMedium}; letter-spacing:${tracking}; color:${labelText}; }
    .edgeLabel .labelBkg, .labelBkg { background-color:${label}; border-radius:${labelRadius}px; padding:${Math.max(1, Math.round(labelPadY / 2))}px ${inset}px; }
  `;
}

function familyThemeCSS(family: string, palette: MermaidPalette): string {
  const { node, nodeText, nodeBorder, line, border, label, labelText, labelSoft, critical, criticalText, stroke, labelRadius } = palette;
  switch (family) {
    case "sequencediagram":
      return `
        rect.actor { fill:${node}; stroke:${nodeBorder}; stroke-width:${stroke}px; rx:${labelRadius}px; ry:${labelRadius}px; }
        text.actor, text.actor tspan { fill:${nodeText}; font-weight:${palette.weightSemibold}; }
        rect.note { fill:${labelSoft}; stroke:${nodeBorder}; stroke-width:${stroke}px; rx:${labelRadius}px; ry:${labelRadius}px; }
        text.noteText, text.noteText tspan { fill:${labelText}; }
        marker circle { fill:${labelText}; }
        .sequenceNumber { fill:${label}; }
        .actor-line { stroke:${border}; stroke-width:${stroke}px; }
        .messageLine0, .messageLine1 { stroke:${line}; stroke-width:${stroke}px; }
        .messageText { fill:${labelText}; }
        .loopLine { stroke:${border}; stroke-width:${stroke}px; }
        .labelBox { fill:${labelSoft}; stroke:${border}; stroke-width:${stroke}px; }
        .labelText, .labelText tspan, .loopText, .loopText tspan { fill:${labelText}; }
      `;
    case "mindmap":
      // Mermaid routes branches behind each node — keep backing opaque.
      return `
        .node.mindmap-node path, .node.mindmap-node rect, .node.mindmap-node polygon,
        .node.mindmap-node circle { fill:${labelSoft}; stroke:${border}; stroke-width:${stroke}px; }
        .node.mindmap-node line { stroke:${border}; }
        .node.mindmap-node text, .node.mindmap-node tspan { fill:${nodeText}; font-weight:${palette.weightSemibold}; }
        .node.mindmap-node .nodeLabel, .node.mindmap-node .nodeLabel p,
        .node.mindmap-node .nodeLabel span { color:${nodeText}; font-weight:${palette.weightSemibold}; }
        .edgePaths path.edge { fill:none; stroke:${line}; stroke-width:${stroke}px; stroke-linecap:round; }
      `;
    case "gantt": {
      const sections = ["0", "1", "2", "3"]
        .map(
          (section) => `
        rect.task.done${section} { fill:${labelSoft}; stroke:${border}; }
        text.taskText.doneText${section} { fill:${labelText}; }
        rect.task.crit${section}, rect.task.activeCrit${section} { fill:${critical}; stroke:${criticalText}; }
        text.taskText.critText${section}, text.taskText.activeCritText${section} { fill:${criticalText}; }
      `,
        )
        .join("");
      return `
        rect.section { fill:${label}; }
        rect.section.section0, rect.section.section2, rect.exclude-range { fill:${labelSoft}; }
        .grid .tick line, .grid path.domain { stroke:${border}; }
        .grid .tick text, text.sectionTitle, text.sectionTitle tspan, text.titleText,
        text.taskTextOutsideLeft, text.taskTextOutsideRight { fill:${labelText}; }
        rect.task { fill:${node}; stroke:${nodeBorder}; }
        text.taskText { fill:${nodeText}; }
        line.today, line.vert { stroke:${criticalText}; }
        ${sections}
      `;
    }
    case "journey":
      return `
        rect.journey-section { fill:${node}; stroke:${border}; }
        text.journey-section, text.journey-section tspan { fill:${nodeText}; }
        rect.task { fill:${labelSoft}; stroke:${border}; }
        text, text.legend, text.legend tspan, text.task, text.task tspan { fill:${labelText}; }
        line.task-line { stroke:${line}; }
        circle.face { fill:${node}; stroke:${line}; }
        path.mouth, line.mouth { fill:none; stroke:${nodeText}; }
      `;
    default:
      return "";
  }
}

/** Build combined Mochie-aligned `themeCSS` for the active diagram family. */
export function buildMermaidThemeCSS(
  family: string,
  palette: MermaidPalette,
  fontSize: number,
): string {
  const isCleanFamily = family === "flowchart" || family === "graph" || family === "statediagram-v2";
  const hasEdgeLabels = EDGE_LABEL_FAMILIES.has(family);
  return (
    (isCleanFamily ? cleanPresentationCSS(palette, fontSize) : "") +
    (hasEdgeLabels ? annotationPresentationCSS(palette, fontSize) : "") +
    familyThemeCSS(family, palette)
  );
}

/** Build Mermaid family layout spacing options aligned with Mochie. */
export function buildMermaidRenderOptions(
  palette: MermaidPalette,
  fontSize: number,
  strict: boolean,
) {
  return {
    flowchart: {
      ...(strict ? { htmlLabels: false } : {}),
      padding: palette.padding,
      nodeSpacing: palette.gap,
      rankSpacing: palette.gap,
      diagramPadding: 12,
      curve: "rounded" as const,
    },
    sequence: {
      diagramMarginX: palette.margin,
      diagramMarginY: palette.padding,
      actorMargin: palette.actorGap,
      boxMargin: palette.boxMargin,
    },
    journey: {
      textPlacement: "tspan" as const,
      width: palette.wrap,
      taskFontFamily: palette.fontFamily,
      taskFontSize: Math.max(11, Math.round(fontSize * 0.875)),
    },
  };
}

/**
 * Fixed palettes for PNG export ("light"/"dark" background choice in the
 * export button). Deliberately NOT token-driven: exports must look the same
 * regardless of the exporting user's active theme.
 */
export const exportThemeVariables = {
  light: {
    primaryColor: "#f0f4f8",
    secondaryColor: "#e8f0fe",
    tertiaryColor: "#fff",
    clusterBkg: "#f5f5f5",
    clusterBorder: "#d5d5d5",
    nodeBorder: "#9ca3af",
    primaryTextColor: "#1a1a1a",
    secondaryTextColor: "#4b5563",
    lineColor: "#6b7280",
  },
  dark: {
    primaryColor: "#374151",
    secondaryColor: "#1f2937",
    tertiaryColor: "#111827",
    clusterBkg: "#1f2937",
    clusterBorder: "#4b5563",
    nodeBorder: "#6b7280",
    primaryTextColor: "#f3f4f6",
    secondaryTextColor: "#d1d5db",
    lineColor: "#9ca3af",
  },
} as const;

/** Build Mochie-aligned export theme config using fixed light/dark palettes. */
export function buildExportMermaidConfig(
  theme: "light" | "dark",
  fontFamily: string,
  fontSize: number,
  family: string,
) {
  const palette = resolveExportPalette(theme, fontFamily);
  const fixed = exportThemeVariables[theme];
  return {
    palette,
    themeVariables: {
      ...buildVariablesFromPalette(palette, fontSize, fixed.secondaryTextColor),
      fontSize: `${fontSize}px`,
    },
    themeCSS: buildMermaidThemeCSS(family, palette, fontSize),
  };
}
