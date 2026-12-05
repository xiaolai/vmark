/**
 * Block Image NodeView
 *
 * Purpose: Custom ProseMirror NodeView for block_image nodes — handles async image
 * resolution (relative/absolute/external paths), double-click-to-popup, context menu,
 * and tooltip interactions.
 *
 * Pipeline: Markdown image → parser creates block_image node → this NodeView renders
 *         → hostMedia.resolveSrc resolves path → img element displays
 *
 * Key decisions:
 *   - The owning tab arrives from the extension option and is handed to
 *     `hostMedia.resolveSrc`, so a relative `src` resolves against this
 *     document rather than whichever tab has focus when the node renders.
 *   - Image src resolution delegated to the host media resolver (hostMedia.resolveSrc)
 *   - Security: a media source carrying a URI scheme is refused; a relative
 *     path may contain `..` and resolves against the document's directory
 *     (#1433) — see plugins/shared/mediaSecurity.ts
 *   - `decoding = "async"`: a full-page scan scrolled into view is decoded off
 *     the main thread instead of stalling the frame that shows it
 *   - A local `src` is resolved, and any `src` assigned, only as the image
 *     nears the viewport (`loadImageNearViewport`): an image-heavy document
 *     resolved, fetched and decoded every image at open (#1565)
 *   - Alt/Option-click opens the read-only image viewer through `hostPopups`;
 *     a plain click stays inert, double-click keeps the editing popup
 *
 * @coordinates-with tiptap.ts — registers this NodeView for the block_image node type
 * @coordinates-with plugins/shared/hostMedia.ts — media path resolution (the host binds services/media/resolveMediaSrc.ts)
 * @coordinates-with plugins/shared/loadImageNearViewport.ts — when the fetch starts
 * @coordinates-with stores/mediaPopupStore.ts — media popup state for click editing
 * @module plugins/blockImage/BlockImageNodeView
 */

import { hostPopups } from "@/plugins/shared/hostPopups";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { isExternalUrl } from "@/plugins/shared/mediaSecurity";
import { loadImageNearViewport } from "@/plugins/shared/loadImageNearViewport";
import { requestImageMenu, requestImageViewer } from "@/plugins/shared/imageNodeViewChrome";
import { hostMedia } from "@/plugins/shared/hostMedia";
import {
  attachMediaLoadHandlers,
  showMediaError,
  clearMediaLoadState,
  selectMediaNode,
  type MediaLoadConfig,
} from "@/plugins/shared/mediaNodeViewHelpers";

const IMAGE_LOAD_CONFIG: MediaLoadConfig = {
  loadEvent: "load",
  loadingClass: "image-loading",
  errorClass: "image-error",
};

/** ProseMirror NodeView that renders a block image with loading/error states. */
export class BlockImageNodeView implements NodeView {
  dom: HTMLElement;
  private img: HTMLImageElement;
  private originalSrc: string;
  private getPos: () => number | undefined;
  private editor: Editor;
  /** Whose document this node belongs to — see the extension option. */
  private ownerTabId: string | undefined;
  /** The editor view's DOM; its scroll container decides when images load. */
  private editorDom: Element | null;
  private cancelLoad: (() => void) | null = null;
  private resolveRequestId = 0;
  private destroyed = false;
  private cleanupHandlers: (() => void) | null = null;

  constructor(
    node: PMNode,
    getPos: () => number | undefined,
    editor: Editor,
    ownerTabId?: string,
    editorDom: Element | null = null,
  ) {
    this.getPos = getPos;
    this.editor = editor;
    this.ownerTabId = ownerTabId;
    this.editorDom = editorDom;
    this.originalSrc = String(node.attrs.src ?? "");

    this.dom = document.createElement("figure");
    this.dom.className = "block-image";
    this.dom.setAttribute("data-type", "block_image");

    this.img = document.createElement("img");
    // Decode off the main thread: a full-page scan scrolled into view was a
    // synchronous decode on the frame that showed it.
    this.img.decoding = "async";
    this.img.tabIndex = -1; // focus restore target; not in the Tab order
    this.img.alt = String(node.attrs.alt ?? "");
    this.img.title = String(node.attrs.title ?? "");

    this.updateSrc(this.originalSrc);

    this.img.addEventListener("contextmenu", this.handleContextMenu);
    this.dom.addEventListener("dblclick", this.handleClick);
    // Alt/Option-click opens the read-only viewer; a plain click stays inert.
    this.dom.addEventListener("click", this.handleAltClick);

    this.dom.appendChild(this.img);
  }

  private handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const pos = this.getPos();
    if (pos === undefined) return;
    requestImageMenu(e, this.originalSrc, pos);
  };

  /** Alt/Option-click: open the read-only viewer, never the editing popup. */
  private handleAltClick = (e: MouseEvent) => {
    if (!e.altKey || !requestImageViewer(this.img)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private handleClick = (e: MouseEvent) => {
    if (e.altKey) return;
    selectMediaNode(this.editor, this.getPos);

    const pos = this.getPos();
    if (pos === undefined) return;

    // Get dimensions from the loaded image
    const dimensions = this.img.naturalWidth > 0
      ? { width: this.img.naturalWidth, height: this.img.naturalHeight }
      : null;

    const rect = this.img.getBoundingClientRect();
    hostPopups.openMediaPopup({
      mediaSrc: this.originalSrc,
      /* v8 ignore next -- @preserve null-coalesce: img.alt is always a string, nullish branch not reached */
      mediaAlt: this.img.alt ?? "",
      mediaNodePos: pos,
      mediaNodeType: "block_image",
      mediaDimensions: dimensions,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      },
    });
  };

  private updateSrc(src: string): void {
    // Bump request ID on every call to cancel any pending async resolution
    const requestId = ++this.resolveRequestId;
    this.cancelLoad?.();
    this.cancelLoad = null;
    // The replaced image's late load/error must not judge the new source.
    this.cleanupHandlers?.();
    this.cleanupHandlers = null;

    // Reset states
    this.img.style.opacity = "1";
    clearMediaLoadState(this.dom, IMAGE_LOAD_CONFIG);
    // Restore original title if it was overwritten by error message
    const originalTitle = this.img.getAttribute("data-original-title");
    if (originalTitle !== null) {
      this.img.title = originalTitle;
      this.img.removeAttribute("data-original-title");
    }

    if (!src) {
      this.img.src = "";
      this.handleError("No image source");
      return;
    }

    if (isExternalUrl(src)) {
      this.dom.classList.add(IMAGE_LOAD_CONFIG.loadingClass);
      this.loadWhenNear(() => {
        this.setupLoadHandlers();
        this.img.src = src;
        // Fast-path: image may already be cached
        if (this.img.complete && this.img.naturalWidth > 0) {
          this.cleanupHandlers?.();
          this.cleanupHandlers = null;
          clearMediaLoadState(this.dom, IMAGE_LOAD_CONFIG);
          this.img.style.opacity = "1";
        }
      });
      return;
    }

    this.img.src = "";
    this.dom.classList.add(IMAGE_LOAD_CONFIG.loadingClass);

    this.loadWhenNear(() =>
      hostMedia.resolveSrc(src, "[BlockImageView]", this.ownerTabId)
        .then((resolvedSrc) => {
          if (this.destroyed || requestId !== this.resolveRequestId) return;
          if (!resolvedSrc) {
            this.handleError("Failed to resolve path");
            return;
          }
          this.setupLoadHandlers();
          this.img.src = resolvedSrc;
        })
        .catch((err: unknown) => {
          if (this.destroyed || requestId !== this.resolveRequestId) return;
          this.handleError(err instanceof Error ? err.message : "Failed to resolve path");
        }),
    );
  }

  /** Run `assign` (which sets the `src`, resolving it first when local) once the image nears the viewport. */
  private loadWhenNear(assign: () => void | Promise<void>): void {
    this.cancelLoad = loadImageNearViewport(this.img, this.editorDom, assign);
  }

  private setupLoadHandlers(): void {
    this.cleanupHandlers?.();
    /* v8 ignore start -- @preserve reason: load/error callbacks only fire on real image load events; jsdom does not fire img load events */
    this.cleanupHandlers = attachMediaLoadHandlers(
      this.img,
      this.dom,
      IMAGE_LOAD_CONFIG,
      () => { this.img.style.opacity = "1"; },
      () => { this.handleError("Failed to load image"); },
    );
    /* v8 ignore stop */
  }

  private handleError(message: string): void {
    // Store original title before showMediaError overwrites it
    /* v8 ignore next -- @preserve defensive guard: data-original-title is only set by this method */
    if (!this.img.hasAttribute("data-original-title")) {
      this.img.setAttribute("data-original-title", this.img.title || "");
    }
    showMediaError(this.dom, this.img, this.originalSrc, message, IMAGE_LOAD_CONFIG);
    this.img.style.opacity = "0.5";
  }

  update(node: PMNode): boolean {
    if (node.type.name !== "block_image") return false;

    this.img.alt = String(node.attrs.alt ?? "");
    this.img.title = String(node.attrs.title ?? "");

    const newSrc = String(node.attrs.src ?? "");
    if (this.originalSrc !== newSrc) {
      this.originalSrc = newSrc;
      this.updateSrc(newSrc);
    }

    return true;
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelLoad?.();
    this.cleanupHandlers?.();
    this.img.removeEventListener("contextmenu", this.handleContextMenu);
    this.dom.removeEventListener("dblclick", this.handleClick);
    this.dom.removeEventListener("click", this.handleAltClick);
  }

  stopEvent(event: Event): boolean {
    if (event.type === "mousedown" || event.type === "click") {
      const target = event.target as HTMLElement;
      return target === this.img || target === this.dom;
    }
    return false;
  }

  selectNode(): void {
    this.dom.classList.add("ProseMirror-selectednode");
    window.getSelection()?.removeAllRanges();
  }

  deselectNode(): void {
    this.dom.classList.remove("ProseMirror-selectednode");
  }
}
