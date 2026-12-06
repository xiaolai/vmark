/**
 * Image Preview Activation — turns an image preview into a labelled button.
 *
 * Purpose: Source mode has no rendered image element to click, so its floating
 * preview is the clickable surface that opens the read-only viewer. This class
 * owns the preview's ARIA/focus/pointer lifecycle; the view owns loading and
 * positioning, and the caller says where the resolved source comes from and
 * what activation should do.
 *
 * Key decisions:
 *   - Only an IMAGE can activate. Audio/video already have native controls and
 *     must not become a button.
 *   - The resolved source is read at activation time, so a click during loading
 *     (or after a failed resolution) stays inert instead of opening an empty
 *     viewer.
 *   - A successful activation clears itself, so a rapid second click cannot
 *     reopen the viewer from a preview the owner is about to hide.
 *
 * @coordinates-with imagePreview/ImagePreviewView.ts — the view that owns it
 * @coordinates-with codemirror/sourceImagePreview.ts — the Source-mode caller
 * @module plugins/imagePreview/activation
 */

import type { MediaType } from "./resolveSrc";

/** What makes an image preview an activatable surface (Source-mode viewer entry). */
export interface ImagePreviewActivation {
  /** Localized accessible name for the clickable preview. */
  label: string;
  /** Called with the resolved source when the user clicks or presses Enter/Space. */
  onActivate: (resolvedSrc: string) => void;
  /** Pointer entered the preview; the owner cancels a pending hide. */
  onPointerEnter?: () => void;
  /** Pointer left the preview; the owner decides whether to dismiss it. */
  onPointerLeave?: () => void;
}

/** Applies and clears the activation affordance on one preview container. */
export class PreviewActivation {
  private current: ImagePreviewActivation | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly getResolvedSrc: () => string,
  ) {
    container.addEventListener("click", this.handleClick);
    container.addEventListener("keydown", this.handleKeyDown);
    container.addEventListener("mouseenter", this.handlePointerEnter);
    container.addEventListener("mouseleave", this.handlePointerLeave);
  }

  /** Make the image preview a labelled, focusable button — or clear it. */
  apply(activation: ImagePreviewActivation | null, type: MediaType) {
    const clickable = type === "image" ? activation : null;
    this.current = clickable;
    this.container.classList.toggle("image-preview-popup--clickable", clickable !== null);
    this.container.classList.toggle("image-preview-popup--interactive", type !== "image");

    if (clickable) {
      this.container.setAttribute("role", "button");
      this.container.setAttribute("tabindex", "0");
      this.container.setAttribute("aria-label", clickable.label);
    } else {
      this.container.removeAttribute("role");
      this.container.removeAttribute("tabindex");
      this.container.removeAttribute("aria-label");
    }
  }

  /** Remove the listeners; the container itself is removed by the view. */
  destroy() {
    this.container.removeEventListener("click", this.handleClick);
    this.container.removeEventListener("keydown", this.handleKeyDown);
    this.container.removeEventListener("mouseenter", this.handlePointerEnter);
    this.container.removeEventListener("mouseleave", this.handlePointerLeave);
  }

  private activate() {
    const activation = this.current;
    const resolvedSrc = this.getResolvedSrc();
    if (!activation || !resolvedSrc) return;
    this.current = null;
    activation.onActivate(resolvedSrc);
  }

  private handleClick = (event: MouseEvent) => {
    if (!this.current) return;
    event.preventDefault();
    event.stopPropagation();
    this.activate();
  };

  private handleKeyDown = (event: KeyboardEvent) => {
    if (!this.current) return;
    if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
    event.preventDefault();
    event.stopPropagation();
    this.activate();
  };

  private handlePointerEnter = () => {
    this.current?.onPointerEnter?.();
  };

  private handlePointerLeave = () => {
    this.current?.onPointerLeave?.();
  };
}
