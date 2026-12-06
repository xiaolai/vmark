/**
 * Source Mode Media Preview Plugin
 *
 * Purpose: Shows a floating media preview (image, video, or audio) when the cursor
 * is inside a markdown image syntax (`![alt](path)`) in Source mode, giving visual
 * feedback without mode-switching.
 *
 * Key decisions:
 *   - Reuses the ImagePreviewView singleton from the WYSIWYG imagePreview plugin
 *     to avoid duplicating media loading and rendering logic
 *   - Detection lives in `sourceMediaRange.ts` — supports image, video, and
 *     audio extensions plus title/angle-bracket syntax.
 *   - An image preview is clickable and keyboard-activatable; it opens the
 *     read-only viewer through `hostPopups.openImageViewer`. The pointer gets a
 *     short grace period on exit so it can cross the gap into the preview.
 *   - Hides preview when media popup is open (avoid visual conflict)
 *   - Debounces cursor position checks to avoid excessive preview updates
 *
 * @coordinates-with imagePreview/ImagePreviewView.ts — shared preview rendering singleton
 * @coordinates-with codemirror/sourceMediaRange.ts — media detection
 * @coordinates-with plugins/shared/hostPopups.ts — opens the read-only viewer
 * @coordinates-with plugins/shared/popupPorts.ts — the media state, injected
 * @module plugins/codemirror/sourceImagePreview
 */

import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { getImagePreviewView, hideImagePreview } from "@/plugins/imagePreview/ImagePreviewView";
import type { ImagePreviewActivation } from "@/plugins/imagePreview/activation";
import type { StoreApi } from "zustand";
import type { MediaPopupState } from "@/plugins/shared/popupPorts";
import { findMediaAtCursor, type MediaRange } from "./sourceMediaRange";
import { hostPopups } from "@/plugins/shared/hostPopups";
import i18n from "@/i18n";

/**
 * Grace period for moving the pointer from the editor into the floating
 * preview. Longer than the few pixels of gap, short enough to feel immediate
 * when the pointer is not heading for the preview.
 */
const HOVER_EXIT_GRACE_MS = 200;

class SourceImagePreviewPlugin {
  private view: EditorView;
  private currentImageRange: MediaRange | null = null;
  private pendingUpdate = false;
  private hoverImageRange: MediaRange | null = null;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundMouseLeave: () => void;
  /** Cached popup-open state — updated via store subscription. */
  private popupOpen = false;
  private unsubPopup: (() => void) | null = null;
  /** Pending hide while the pointer may be moving into the preview. */
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(view: EditorView, mediaPopup: StoreApi<MediaPopupState>) {
    this.view = view;

    // Subscribe to popup state so we avoid per-event getState() calls
    this.popupOpen = mediaPopup.getState().isOpen;
    this.unsubPopup = mediaPopup.subscribe((state) => {
      this.popupOpen = state.isOpen;
      if (this.popupOpen) this.hidePreview();
    });

    this.scheduleCheck();

    // Bind hover handlers
    this.boundMouseMove = this.handleMouseMove.bind(this);
    this.boundMouseLeave = this.handleMouseLeave.bind(this);
    view.dom.addEventListener("mousemove", this.boundMouseMove);
    view.dom.addEventListener("mouseleave", this.boundMouseLeave);
  }

  update(update: ViewUpdate) {
    /* v8 ignore next -- @preserve else path: update with neither selectionSet nor docChanged not triggered in tests */
    if (update.selectionSet || update.docChanged) {
      this.scheduleCheck();
    }
  }

  /** True when the image edit popup is open — suppresses all preview. */
  private isPopupSuppressing(): boolean {
    if (!this.popupOpen) return false;
    this.hidePreview();
    return true;
  }

  private handleMouseMove(e: MouseEvent) {
    if (this.isPopupSuppressing()) return;

    // The pointer came back into the editor, so it is not on its way into the
    // preview after all.
    this.cancelScheduledHide();

    // Get position from mouse coordinates
    const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos === null) {
      this.clearHoverPreview();
      return;
    }

    // Check for media at hover position
    const imageRange = findMediaAtCursor(this.view, pos);

    // If we're hovering over same image, do nothing
    if (
      imageRange &&
      this.hoverImageRange &&
      imageRange.from === this.hoverImageRange.from &&
      imageRange.to === this.hoverImageRange.to
    ) {
      return;
    }

    // If cursor is in an image, let cursor-based preview take priority
    if (this.currentImageRange) {
      return;
    }

    if (imageRange) {
      this.hoverImageRange = imageRange;
      this.showPreviewForRange(imageRange);
    } else {
      this.clearHoverPreview();
    }
  }

  private handleMouseLeave() {
    // A cursor-based preview does not depend on the pointer; leave it alone.
    if (this.currentImageRange) return;
    this.clearHoverPreview();
  }

  /**
   * Retire a hover preview after a short grace period so the pointer can cross
   * the gap into the preview and click it. Entering the preview cancels this.
   */
  private clearHoverPreview() {
    if (this.hoverImageRange && !this.currentImageRange) {
      this.scheduleHide();
    }
  }

  private scheduleHide() {
    this.cancelScheduledHide();
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      /* v8 ignore next -- @preserve cursor re-entered during the grace period */
      if (this.currentImageRange) return;
      this.hidePreview();
    }, HOVER_EXIT_GRACE_MS);
  }

  private cancelScheduledHide() {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private scheduleCheck() {
    // Defer layout reading to after the update cycle
    if (this.pendingUpdate) return;
    this.pendingUpdate = true;
    requestAnimationFrame(() => {
      this.pendingUpdate = false;
      this.checkImageAtCursor();
    });
  }

  private checkImageAtCursor() {
    const { from, to } = this.view.state.selection.main;

    // Only show preview for collapsed selection (cursor, not range)
    if (from !== to) {
      this.hidePreview();
      return;
    }

    if (this.isPopupSuppressing()) return;

    // Check for media markdown at cursor
    const imageRange = findMediaAtCursor(this.view, from);
    if (imageRange) {
      this.currentImageRange = imageRange;
      this.showPreview();
      return;
    }

    this.hidePreview();
  }

  private showPreviewForRange(imageRange: MediaRange) {
    /* v8 ignore next -- @preserve early return: popup suppressing path not triggered in tests */
    if (this.isPopupSuppressing()) return;

    const preview = getImagePreviewView();

    // Get coordinates for the media range
    const fromCoords = this.view.coordsAtPos(imageRange.from);
    const toCoords = this.view.coordsAtPos(imageRange.to);

    if (!fromCoords || !toCoords) {
      return;
    }

    const anchorRect = {
      top: Math.min(fromCoords.top, toCoords.top),
      left: Math.min(fromCoords.left, toCoords.left),
      bottom: Math.max(fromCoords.bottom, toCoords.bottom),
      right: Math.max(toCoords.right, fromCoords.right),
    };

    const activation = this.buildActivation(imageRange);

    if (preview.isVisible()) {
      // Update existing preview
      preview.updateContent(imageRange.path, anchorRect, imageRange.type, activation);
    } else {
      // Show new preview
      preview.show(imageRange.path, anchorRect, this.view.dom, imageRange.type, activation);
    }
  }

  /**
   * A clickable image preview opens the read-only viewer. The preview is the
   * Source-mode stand-in for the WYSIWYG image surface; video and audio keep
   * their own native controls and are not activatable.
   */
  private buildActivation(imageRange: MediaRange): ImagePreviewActivation | null {
    if (imageRange.type !== "image") return null;
    return {
      label: i18n.t("editor:imageMenu.viewImage"),
      onActivate: (resolvedSrc) => this.openViewer(resolvedSrc, imageRange.alt),
      onPointerEnter: () => this.cancelScheduledHide(),
      // Retire a hover preview only. A cursor-triggered preview does not depend
      // on the pointer, so this is the same path as the editor's own mouseleave
      // rather than hidePreview(), which would also clear a live cursor range.
      onPointerLeave: () => this.clearHoverPreview(),
    };
  }

  private openViewer(resolvedSrc: string, alt: string) {
    this.cancelScheduledHide();
    // Hide first so the floating preview cannot sit over the modal (and a
    // second rapid click has no surface left to activate).
    this.hidePreview();
    hostPopups.openImageViewer({
      src: resolvedSrc,
      alt,
      trigger: this.view.contentDOM,
    });
  }

  private showPreview() {
    /* v8 ignore next -- @preserve early return: currentImageRange is always set before showPreview is called */
    if (!this.currentImageRange) return;
    this.showPreviewForRange(this.currentImageRange);
  }

  private hidePreview() {
    this.cancelScheduledHide();
    this.currentImageRange = null;
    this.hoverImageRange = null;
    hideImagePreview();
  }

  destroy() {
    this.cancelScheduledHide();
    this.unsubPopup?.();
    this.view.dom.removeEventListener("mousemove", this.boundMouseMove);
    this.view.dom.removeEventListener("mouseleave", this.boundMouseLeave);
    this.hidePreview();
  }
}

export function createSourceImagePreviewPlugin(mediaPopup: StoreApi<MediaPopupState>) {
  return ViewPlugin.define((view) => new SourceImagePreviewPlugin(view, mediaPopup));
}
