/**
 * Mermaid Preview Renderer
 *
 * Dispatches diagram rendering for mermaid, graphviz, markmap, and SVG blocks.
 * Manages render tokens to discard stale async results.
 *
 * Key decisions: the renderers come from the `diagramPreviewRegistry` seam,
 * contributed by the host at startup, never from imports of the diagram
 * plugins (`plugin-isolation`). A family with no bound renderer renders as a
 * visible failure rather than an empty preview.
 *
 * @coordinates-with plugins/shared/diagramPreviewRegistry.ts — where the renderers come from
 * @module plugins/mermaidPreview/mermaidPreviewRender
 */

import i18n from "@/i18n";
import { cleanupDescendants } from "@/plugins/shared/diagramCleanup";
import {
  diagramPreviewer,
  type DiagramPreviewKind,
} from "@/plugins/shared/diagramPreviewRegistry";
import { sanitizeSvg } from "@/utils/sanitize";
import { diagramWarn } from "@/utils/debug";
import { errorMessage } from "@/utils/errorMessage";

export interface RenderContext {
  preview: HTMLElement;
  error: HTMLElement;
  currentLanguage: string;
  renderToken: number;
  /** Returns the live render token from the owner, for async staleness checks. */
  getCurrentToken: () => number;
  applyZoom: () => void;
}

/** The renderer family a fence language draws with. */
function previewKindOf(language: string): DiagramPreviewKind {
  if (language === "svg" || language === "markmap") return language;
  if (language === "dot" || language === "graphviz") return "graphviz";
  return "mermaid";
}

/** Put the preview into its error state with a translated message. */
function showFailure(ctx: RenderContext, messageKey: string): void {
  ctx.preview.innerHTML = "";
  ctx.preview.classList.add("mermaid-preview-error-state");
  ctx.error.textContent = i18n.t(messageKey);
}

/** Paint an async SVG render (mermaid, graphviz) unless a newer render superseded it. */
function paintAsyncSvg(
  render: Promise<string | null>,
  ctx: RenderContext,
  token: number,
  invalidKey: string,
  label: string,
): void {
  ctx.preview.innerHTML = '<div class="mermaid-preview-loading"></div>';
  ctx.preview.firstElementChild!.textContent = i18n.t("editor:preview.rendering");

  render
    .then((svg) => {
      if (token !== ctx.getCurrentToken()) return;
      if (!svg) return showFailure(ctx, invalidKey);
      ctx.preview.innerHTML = sanitizeSvg(svg);
      ctx.error.textContent = "";
      ctx.applyZoom();
    })
    .catch((error: unknown) => {
      if (token !== ctx.getCurrentToken()) return;
      diagramWarn(`${label} render failed:`, errorMessage(error));
      showFailure(ctx, "editor:preview.renderFailed");
    });
}

/** Mount a markmap into a fresh SVG element unless a newer render superseded it. */
function paintMarkmap(
  render: (target: SVGSVGElement, source: string) => Promise<unknown>,
  source: string,
  ctx: RenderContext,
  token: number,
): void {
  cleanupDescendants(ctx.preview);
  ctx.preview.innerHTML = "";
  const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svgEl.style.width = "100%";
  svgEl.style.height = "100%";
  ctx.preview.appendChild(svgEl);

  render(svgEl, source)
    .then((instance) => {
      if (token !== ctx.getCurrentToken()) return;
      if (!instance) return showFailure(ctx, "editor:preview.invalidMarkmapSyntax");
      ctx.error.textContent = "";
    })
    .catch((error: unknown) => {
      if (token !== ctx.getCurrentToken()) return;
      diagramWarn("Markmap render failed:", errorMessage(error));
      showFailure(ctx, "editor:preview.renderFailed");
    });
}

/** No renderer is bound for `kind`: fail visibly rather than paint a blank preview. */
function failUnbound(ctx: RenderContext, kind: DiagramPreviewKind, token: number): number {
  diagramWarn(`No ${kind} previewer is bound; cannot render the preview.`);
  showFailure(ctx, "editor:preview.renderFailed");
  return token;
}

/**
 * Render diagram content into the preview element.
 * Returns the updated renderToken so the caller can track it.
 */
export function renderPreview(content: string, ctx: RenderContext): number {
  const trimmed = content.trim();
  ctx.error.textContent = "";
  ctx.preview.classList.remove("mermaid-preview-error-state");

  // EVERY render request advances the token — including empty and synchronous
  // ones. Otherwise a pending async render still matches getCurrentToken()
  // and paints stale output over the newer empty/SVG state (audit finding).
  const currentToken = ++ctx.renderToken;

  if (!trimmed) {
    ctx.preview.innerHTML = "";
    ctx.preview.classList.add("mermaid-preview-empty");
    return currentToken;
  }

  ctx.preview.classList.remove("mermaid-preview-empty");

  // @edge-case each branch checks its renderer is bound (a popup lifted out
  // of the app, or a host that skipped registration) and fails visibly.
  const kind = previewKindOf(ctx.currentLanguage);

  // SVG blocks: synchronous render, no loading state
  if (kind === "svg") {
    const render = diagramPreviewer("svg");
    if (!render) return failUnbound(ctx, kind, currentToken);
    const rendered = render(trimmed);
    if (!rendered) {
      showFailure(ctx, "editor:preview.invalidSvg");
      return currentToken;
    }
    ctx.preview.innerHTML = sanitizeSvg(rendered);
    ctx.error.textContent = "";
    ctx.applyZoom();
    return currentToken;
  }

  // Markmap blocks: live SVG render
  if (kind === "markmap") {
    const render = diagramPreviewer("markmap");
    if (!render) return failUnbound(ctx, kind, currentToken);
    paintMarkmap(render, trimmed, ctx, currentToken);
    return currentToken;
  }

  // Graphviz (dot) and mermaid blocks: async render with loading state
  if (kind === "graphviz") {
    const render = diagramPreviewer("graphviz");
    if (!render) return failUnbound(ctx, kind, currentToken);
    paintAsyncSvg(render(trimmed), ctx, currentToken, "editor:preview.renderFailed", "Graphviz");
    return currentToken;
  }

  const render = diagramPreviewer("mermaid");
  if (!render) return failUnbound(ctx, kind, currentToken);
  paintAsyncSvg(render(trimmed), ctx, currentToken, "editor:preview.invalidMermaidSyntax", "Mermaid");
  return currentToken;
}
