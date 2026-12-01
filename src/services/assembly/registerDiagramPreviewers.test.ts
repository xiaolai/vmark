/**
 * The app's contribution of the diagram renderers to the preview seam.
 *
 * @coordinates-with services/assembly/registerDiagramPreviewers.ts
 * @module services/assembly/registerDiagramPreviewers.test
 */
import { afterEach, describe, expect, it } from "vitest";
import { registerDiagramPreviewers } from "./registerDiagramPreviewers";
import { bindPluginHostSettings } from "./bindHostSettings";
import { diagramPreviewer, resetDiagramPreviewers } from "@/plugins/shared/diagramPreviewRegistry";
import { renderMermaid } from "@/plugins/mermaid";
import { renderGraphviz } from "@/plugins/graphviz";
import { renderMarkmapToElement } from "@/plugins/markmap";
import { renderSvgBlock } from "@/plugins/svg/svgRender";

afterEach(resetDiagramPreviewers);

describe("registerDiagramPreviewers", () => {
  it("contributes the real renderer for every diagram family", () => {
    registerDiagramPreviewers();

    expect(diagramPreviewer("svg")).toBe(renderSvgBlock);
    expect(diagramPreviewer("markmap")).toBe(renderMarkmapToElement);
    expect(diagramPreviewer("graphviz")).toBe(renderGraphviz);
    expect(diagramPreviewer("mermaid")).toBe(renderMermaid);
  });

  it("renders an SVG fence end to end through the seam", () => {
    registerDiagramPreviewers();

    const svg = diagramPreviewer("svg");
    expect(svg?.('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toContain("<rect");
    expect(svg?.("not svg")).toBeNull();
  });

  it("is idempotent — registering twice keeps one working set", () => {
    registerDiagramPreviewers();
    registerDiagramPreviewers();

    expect(diagramPreviewer("svg")).toBe(renderSvgBlock);
  });

  it("is run by the startup binding, so the app never ships an unbound popup", () => {
    bindPluginHostSettings();

    expect(diagramPreviewer("mermaid")).toBe(renderMermaid);
    expect(diagramPreviewer("svg")).toBe(renderSvgBlock);
  });
});
