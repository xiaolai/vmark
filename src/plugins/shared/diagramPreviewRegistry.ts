/**
 * Purpose: the diagram renderers the Source-mode preview popup draws through.
 *
 * The popup (`plugins/mermaidPreview`) shows a live preview of a mermaid,
 * graphviz, markmap or SVG fence. Rendering each of those is another plugin's
 * job, and a plugin importing a peer plugin is exactly the edge
 * `plugin-isolation` forbids. So the popup reads its renderers from this seam
 * and the host contributes them at startup — the same host-owned, peer-
 * contributed shape as `plugins/codePreview/fenceRegistry.ts`, keyed by the
 * four render CONTRACTS the popup distinguishes (an SVG string, a markmap
 * mounted into an element, a synchronous SVG block) rather than by language.
 *
 * The default is UNBOUND (null), not a no-op renderer: a silent no-op would
 * paint an empty preview that looks like an empty diagram. The caller turns
 * null into a visible render failure instead.
 *
 * @coordinates-with services/assembly/registerDiagramPreviewers.ts — the app's binding
 * @coordinates-with plugins/mermaidPreview/mermaidPreviewRender.ts — the sole consumer
 * @module plugins/shared/diagramPreviewRegistry
 */

/** The render contracts the preview popup draws with, one per diagram family. */
export interface DiagramPreviewers {
  /** Mermaid source to SVG markup; null when the source does not parse. */
  mermaid: (source: string) => Promise<string | null>;
  /** Graphviz (`dot`) source to SVG markup; null when the source does not parse. */
  graphviz: (source: string) => Promise<string | null>;
  /** Mount a markmap of `source` into `target`; null when nothing could be drawn. */
  markmap: (target: SVGSVGElement, source: string) => Promise<unknown>;
  /** An SVG fence to SVG markup, synchronously; null when it is not valid SVG. */
  svg: (source: string) => string | null;
}

/** A diagram family the popup can preview. */
export type DiagramPreviewKind = keyof DiagramPreviewers;

let bound: Partial<DiagramPreviewers> = {};

/**
 * Bind the host's diagram renderers. Called once at startup; repeating it
 * REPLACES the whole set (never merges), so it is idempotent.
 */
export function bindDiagramPreviewers(previewers: Partial<DiagramPreviewers>): void {
  bound = { ...previewers };
}

/** Restore the unbound state. Tests only. */
export function resetDiagramPreviewers(): void {
  bound = {};
}

/** The renderer bound for `kind`, read fresh on every call; null when none is. */
export function diagramPreviewer<K extends DiagramPreviewKind>(
  kind: K,
): DiagramPreviewers[K] | null {
  return bound[kind] ?? null;
}
