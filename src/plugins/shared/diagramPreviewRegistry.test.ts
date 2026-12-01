// @vitest-environment node
// The diagram-previewer seam the Source-mode preview popup renders through.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bindDiagramPreviewers,
  diagramPreviewer,
  resetDiagramPreviewers,
  type DiagramPreviewers,
} from "./diagramPreviewRegistry";

afterEach(resetDiagramPreviewers);

const KINDS = ["mermaid", "graphviz", "markmap", "svg"] as const;

describe("diagramPreviewRegistry", () => {
  it.each(KINDS)("has no %s previewer until bound, so the caller can say so", (kind) => {
    expect(diagramPreviewer(kind)).toBeNull();
  });

  it("returns exactly the renderer bound for each kind", () => {
    const previewers: DiagramPreviewers = {
      mermaid: vi.fn(async () => "<svg>m</svg>"),
      graphviz: vi.fn(async () => "<svg>g</svg>"),
      markmap: vi.fn(async () => ({ fit: () => {} })),
      svg: vi.fn(() => "<svg>s</svg>"),
    };
    bindDiagramPreviewers(previewers);

    for (const kind of KINDS) expect(diagramPreviewer(kind)).toBe(previewers[kind]);
  });

  it("binds a subset without inventing the rest", () => {
    const svg = vi.fn(() => null);
    bindDiagramPreviewers({ svg });

    expect(diagramPreviewer("svg")).toBe(svg);
    expect(diagramPreviewer("mermaid")).toBeNull();
  });

  it("rebinding replaces rather than merges, and is safe to repeat", () => {
    const first = vi.fn(async () => null);
    const second = vi.fn(async () => null);
    bindDiagramPreviewers({ mermaid: first, graphviz: first });
    bindDiagramPreviewers({ mermaid: second });
    bindDiagramPreviewers({ mermaid: second });

    expect(diagramPreviewer("mermaid")).toBe(second);
    expect(diagramPreviewer("graphviz")).toBeNull();
  });

  it("reset restores the unbound state", () => {
    bindDiagramPreviewers({ svg: () => "<svg/>" });
    resetDiagramPreviewers();

    expect(diagramPreviewer("svg")).toBeNull();
  });
});
