/**
 * Tests for Mochie-style Mermaid SVG geometry post-processing.
 */

import { describe, it, expect, vi } from "vitest";
import { diagramWarn } from "@/utils/debug";
import { resolveExportPalette } from "./colorPalette";
import { styleMermaidSvg } from "./svgPostProcess";

vi.mock("@/utils/debug", () => ({
  diagramWarn: vi.fn(),
}));

const palette = resolveExportPalette("light", "system-ui, sans-serif");

describe("styleMermaidSvg", () => {
  it("returns minimal mock or invalid SVG unchanged and warns on XML parsererror", () => {
    expect(styleMermaidSvg("<svg>live</svg>", "flowchart", palette)).toBe("<svg>live</svg>");
    expect(styleMermaidSvg("not svg", "flowchart", palette)).toBe("not svg");
    expect(diagramWarn).toHaveBeenCalledWith(
      "Mermaid SVG post-process skipped due to XML parsererror",
    );
    expect(styleMermaidSvg("", "flowchart", palette)).toBe("");
  });

  it("handles flowchart-* aliases and float-epsilon diamond vertices", () => {
    const input = `<svg viewBox="0 0 100 100">
      <g class="node"><rect class="basic label-container" x="0" y="0" width="40" height="20"/></g>
      <g class="node"><polygon class="label-container" points="0,-20 20,0.2 0.25,20 -20,0"/></g>
      <g class="node"><polygon class="label-container" points="0,-20 20,1.5 1.5,20 -20,0"/></g>
    </svg>`;
    const out = styleMermaidSvg(input, "flowchart-v2", palette);
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    expect(doc.querySelector(".node > rect.basic")?.getAttribute("rx")).toBe(
      String(palette.nodeRadius),
    );
    const polygons = doc.querySelectorAll(".node > polygon.label-container");
    expect(polygons[0].classList.contains("vmark-decision")).toBe(true);
    expect(polygons[1].classList.contains("vmark-decision")).toBe(false);
  });

  it("rounds flowchart nodes/clusters, tags diamond decisions, and converts point markers to open chevrons", () => {
    const input = `<svg viewBox="0 0 200 100">
      <defs>
        <marker id="m1-pointEnd" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="8" markerHeight="8">
          <path d="M 0 0 L 10 5 L 0 10 z"/>
        </marker>
      </defs>
      <g class="cluster"><rect x="0" y="0" width="120" height="80"/></g>
      <g class="node"><rect class="basic label-container" x="10" y="10" width="60" height="30"/></g>
      <g class="node"><polygon class="label-container" points="0,-20 20,0 0,20 -20,0"/></g>
      <g class="node"><polygon class="label-container" points="0,0 20,0 30,20 10,20"/></g>
    </svg>`;

    const out = styleMermaidSvg(input, "flowchart", palette);
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");

    const nodeRect = doc.querySelector(".node > rect.basic")!;
    expect(nodeRect.getAttribute("rx")).toBe(String(palette.nodeRadius));
    expect(nodeRect.getAttribute("ry")).toBe(String(palette.nodeRadius));

    const clusterRect = doc.querySelector(".cluster > rect")!;
    expect(clusterRect.getAttribute("rx")).toBe(String(palette.nodeRadius));

    const polygons = doc.querySelectorAll(".node > polygon.label-container");
    expect(polygons[0].classList.contains("vmark-decision")).toBe(true);
    expect(polygons[1].classList.contains("vmark-decision")).toBe(false);

    const markerPath = doc.querySelector('marker[id$="-pointEnd"] path')!;
    expect(markerPath.getAttribute("d")).not.toContain("z");
    expect(markerPath.getAttribute("style")).toContain("fill:none");
    expect(markerPath.getAttribute("style")).toContain("stroke-linecap:round");
  });

  it("pads SVG edge-label backgrounds symmetrically and expands viewBox", () => {
    const input = `<svg viewBox="0 0 100 50">
      <g class="edgeLabel"><g class="label">
        <rect class="background" x="10" y="10" width="40" height="20" style="opacity:0.5"/>
      </g></g>
    </svg>`;

    const out = styleMermaidSvg(input, "flowchart", palette);
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    const rect = doc.querySelector("rect.background")!;
    expect(Number(rect.getAttribute("width"))).toBe(40 + palette.inset * 2);
    expect(Number(rect.getAttribute("height"))).toBe(20 + palette.labelPadY * 2);
    expect(rect.getAttribute("rx")).toBe(String(palette.labelRadius));
    expect(rect.getAttribute("style")).toContain("opacity:1");
    expect(rect.getAttribute("style")).toContain(`fill:${palette.label}`);

    const vb = doc.documentElement.getAttribute("viewBox")!.split(/\s+/).map(Number);
    expect(vb[0]).toBeLessThan(0);
    expect(vb[2]).toBeGreaterThan(100);
  });

  it("rounds stateDiagram-v2 nodes and centers single-text SVG labels", () => {
    const input = `<svg viewBox="0 0 120 60">
      <g class="node statediagram-state">
        <rect class="basic label-container" x="10" y="10" width="100" height="40"/>
        <g class="label" transform="translate(20, 30)">
          <text x="0"><tspan x="0">Ready</tspan></text>
        </g>
      </g>
    </svg>`;

    const out = styleMermaidSvg(input, "statediagram-v2", palette);
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    const rect = doc.querySelector("rect.basic")!;
    expect(rect.getAttribute("rx")).toBe(String(palette.nodeRadius));
    const text = doc.querySelector("text")!;
    expect(text.getAttribute("x")).toBe("40");
    expect(text.getAttribute("text-anchor")).toBe("middle");
    expect(text.querySelector("tspan")!.getAttribute("x")).toBe("40");
  });
});
