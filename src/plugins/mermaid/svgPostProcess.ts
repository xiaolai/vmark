/**
 * Mermaid SVG Geometry Post-Processor
 *
 * Applies Mochie's refined vector geometry to rendered Mermaid SVGs before
 * they are mounted or exported:
 *   - Rounded rectangle corners on flowchart/state nodes and clusters
 *   - Dashed-diamond classification (`.vmark-decision`) for decision nodes
 *   - Crisp open-chevron arrowheads on `-pointEnd` / `-pointStart` markers
 *   - Symmetric padding, rounded corners, and opaque canvas fill on SVG edge
 *     label backgrounds (with viewBox expansion so annotations never clip)
 *   - Centered text rows on simple rectangular `stateDiagram-v2` SVG nodes
 *
 * Safe no-op for non-SVG strings, minimal mock SVGs, or environments without
 * DOMParser (such as node-only unit tests).
 *
 * @coordinates-with plugin.ts — runs on rendered SVGs before ensureSvgSize
 * @coordinates-with themeConfig.ts — pairs with .vmark-decision and edgeLabel CSS
 * @module plugins/mermaid/svgPostProcess
 */

import { diagramWarn } from "@/utils/debug";
import type { MermaidPalette } from "./colorPalette";
import { EDGE_LABEL_FAMILIES, normalizeMermaidFamily } from "./themeConfig";

const DIAMOND_EPSILON = 0.5;

function roundFlowchartAndClusterRects(root: Element, palette: MermaidPalette): boolean {
  let changed = false;
  const nodeRadius = String(palette.nodeRadius);
  const labelRadius = String(palette.labelRadius);

  for (const rect of root.querySelectorAll(".node > rect.basic, .cluster > rect, .edgeLabel .label rect")) {
    const isBox = rect.classList.contains("basic") || rect.parentElement?.classList.contains("cluster");
    const radius = isBox ? nodeRadius : labelRadius;
    rect.setAttribute("rx", radius);
    rect.setAttribute("ry", radius);
    changed = true;
  }

  for (const polygon of root.querySelectorAll(".node > polygon.label-container")) {
    // A diamond has four axis extrema, unlike a slanted input/output box.
    const points = polygon.getAttribute("points")?.trim().split(/[\s,]+/).map(Number);
    if (
      points?.length === 8 &&
      points.every(Number.isFinite) &&
      Math.abs(points[0] - points[4]) <= DIAMOND_EPSILON &&
      Math.abs(points[3] - points[7]) <= DIAMOND_EPSILON
    ) {
      polygon.classList.add("vmark-decision");
      changed = true;
    }
  }

  return changed;
}

function refinePointMarkers(root: Element, palette: MermaidPalette): boolean {
  let changed = false;
  for (const marker of root.querySelectorAll('marker[id$="-pointEnd"], marker[id$="-pointStart"]')) {
    const path = marker.querySelector("path");
    if (!path) continue;
    const box = marker.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (!box || box.length !== 4 || !box.every(Number.isFinite)) continue;
    const [x, y, width, height] = box as [number, number, number, number];
    if (width <= 0 || height <= 0) continue;

    const markerWidth = parseFloat(marker.getAttribute("markerWidth") ?? "");
    const stroke = markerWidth > 0 ? (palette.stroke * width) / markerWidth : palette.stroke;
    const tip = x + width / 2;
    const inset = Math.min(palette.stroke, width / 2, height / 2);
    const tail = marker.id.endsWith("-pointEnd") ? x + inset : x + width - inset;

    marker.setAttribute("refX", String(tip));
    path.setAttribute(
      "d",
      `M${tail} ${y + inset} L${tip} ${y + height / 2} L${tail} ${y + height - inset}`,
    );
    path.setAttribute(
      "style",
      `fill:none;stroke:${palette.line};stroke-width:${stroke};stroke-linecap:round;stroke-linejoin:round`,
    );
    changed = true;
  }
  return changed;
}

function padSvgAnnotations(root: Element, palette: MermaidPalette): boolean {
  const backgrounds = root.querySelectorAll(".edgeLabel .label rect.background[width][height]");
  if (!backgrounds.length) return false;

  const paint = `opacity:1;fill:${palette.label};stroke:none;stroke-width:${palette.stroke}px`;
  const view = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (view?.length === 4 && view.every(Number.isFinite)) {
    const [x, y, width, height] = view as [number, number, number, number];
    const margin = Math.max(palette.inset, palette.labelPadY) + palette.stroke;
    root.setAttribute(
      "viewBox",
      [x - margin, y - margin, width + margin * 2, height + margin * 2].join(" "),
    );
  }

  for (const rect of backgrounds) {
    rect.setAttribute("style", paint);
    const width = Number(rect.getAttribute("width"));
    const height = Number(rect.getAttribute("height"));
    if (!(width > 0 && height > 0)) continue;
    rect.setAttribute("x", String(Number(rect.getAttribute("x")) - palette.inset));
    rect.setAttribute("y", String(Number(rect.getAttribute("y")) - palette.labelPadY));
    rect.setAttribute("width", String(width + palette.inset * 2));
    rect.setAttribute("height", String(height + palette.labelPadY * 2));
    rect.setAttribute("rx", String(palette.labelRadius));
    rect.setAttribute("ry", String(palette.labelRadius));
  }
  return true;
}

function styleStateNodes(root: Element, palette: MermaidPalette): boolean {
  let changed = false;
  for (const rect of root.querySelectorAll(".node.statediagram-state > rect.basic.label-container")) {
    rect.setAttribute("rx", String(palette.nodeRadius));
    rect.setAttribute("ry", String(palette.nodeRadius));
    changed = true;

    const label = rect.parentElement?.querySelector(":scope > g.label");
    const text = label?.querySelector("text");
    if (!label || !text || label.querySelectorAll("text").length !== 1) continue;
    const origin = label.getAttribute("transform")?.match(/^translate\(([^, ]+)[, ]+([^ ]+)\)$/);
    if (!origin) continue;
    const center = Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")) / 2 - Number(origin[1]);
    if (!Number.isFinite(center)) continue;
    for (const row of [text, ...text.querySelectorAll(":scope > tspan[x]")]) {
      row.setAttribute("x", String(center));
      row.setAttribute("text-anchor", "middle");
    }
  }
  return changed;
}

/**
 * Post-process a Mermaid SVG string with Mochie geometry (rounded boxes,
 * dashed diamonds, open-chevron arrowheads, padded plain edge-label masks,
 * centered state labels). Returns the original string untouched if parsing
 * fails or no geometry nodes matched.
 */
export function styleMermaidSvg(
  svg: string,
  family: string,
  palette: MermaidPalette,
): string {
  if (!svg || typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return svg;
  }

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  } catch {
    return svg;
  }

  if (doc.getElementsByTagName("parsererror").length > 0) {
    diagramWarn("Mermaid SVG post-process skipped due to XML parsererror");
    return svg;
  }
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") return svg;

  const normalized = normalizeMermaidFamily(family);
  const isFlowchart = normalized === "flowchart" || normalized === "graph";
  const isState = normalized === "statediagram-v2";
  const hasEdgeLabels = EDGE_LABEL_FAMILIES.has(normalized);

  let changed = false;
  if (hasEdgeLabels) {
    if (padSvgAnnotations(root, palette)) changed = true;
  }
  if (isState) {
    if (styleStateNodes(root, palette)) changed = true;
  }
  if (isFlowchart) {
    if (roundFlowchartAndClusterRects(root, palette)) changed = true;
    if (refinePointMarkers(root, palette)) changed = true;
  } else if (isState) {
    if (refinePointMarkers(root, palette)) changed = true;
  }

  return changed ? new XMLSerializer().serializeToString(root) : svg;
}
