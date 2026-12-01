/**
 * Purpose: contribute the app's diagram renderers to the preview seam, so the
 * Source-mode preview popup draws mermaid, graphviz, markmap and SVG fences
 * without importing those plugins itself.
 *
 * Run once at startup from `bindPluginHostSettings()`. Idempotent: binding
 * replaces the whole set, so a test may call it again safely.
 *
 * @coordinates-with plugins/shared/diagramPreviewRegistry.ts — the seam
 * @coordinates-with services/assembly/bindHostSettings.ts — the caller
 * @module services/assembly/registerDiagramPreviewers
 */

import { bindDiagramPreviewers } from "@/plugins/shared/diagramPreviewRegistry";
import { renderMermaid } from "@/plugins/mermaid";
import { renderGraphviz } from "@/plugins/graphviz";
import { renderMarkmapToElement } from "@/plugins/markmap";
import { renderSvgBlock } from "@/plugins/svg/svgRender";

/** Bind every diagram family the preview popup can draw to its real renderer. */
export function registerDiagramPreviewers(): void {
  bindDiagramPreviewers({
    mermaid: renderMermaid,
    graphviz: renderGraphviz,
    markmap: renderMarkmapToElement,
    svg: renderSvgBlock,
  });
}
