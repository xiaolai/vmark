/**
 * Image NodeView Chrome — the pointer requests inline and block image node
 * views send to the host.
 *
 * Purpose: one place decides what the image context menu receives and what the
 * read-only viewer receives, so the two node views cannot drift. Both use the
 * RENDERED `src` attribute (the resolved asset URL), not the document's
 * portable relative path.
 *
 * @coordinates-with plugins/shared/hostPopups.ts — the chrome seam
 * @coordinates-with plugins/imageView/plugin.ts — inline consumer
 * @coordinates-with plugins/blockImage/BlockImageNodeView.ts — block consumer
 * @module plugins/shared/imageNodeViewChrome
 */

import { hostPopups } from "./hostPopups";

/** Right-click on an image: open the image context menu at the pointer. */
export function requestImageMenu(
  event: MouseEvent,
  imageSrc: string,
  imageNodePos: number,
): void {
  hostPopups.openImageMenu({
    position: { x: event.clientX, y: event.clientY },
    imageSrc,
    imageNodePos,
  });
}

/**
 * Alt/Option-click on a rendered image: ask the host to open the viewer.
 *
 * Returns false when no `src` has rendered yet, so the caller stays inert
 * instead of opening a modal with nothing to show.
 */
export function requestImageViewer(img: HTMLImageElement): boolean {
  const src = img.currentSrc || img.getAttribute("src") || "";
  if (!src) return false;
  hostPopups.openImageViewer({ src, alt: img.alt, trigger: img });
  return true;
}
