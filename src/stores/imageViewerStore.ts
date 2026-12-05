/**
 * Image Viewer Store — open/close state for the read-only image viewer.
 *
 * Purpose: one request from a node view or the image context menu opens a
 * modal that renders the image the document already resolved. The viewer never
 * mutates the document; this store only says what to show, what to announce,
 * and which element gets focus back when the modal closes.
 *
 * Key decisions:
 *   - A request with no usable `src` is INERT rather than an error dialog:
 *     an empty source has nothing to display, and opening a broken modal for it
 *     would interrupt the user for no action they can take.
 *   - `openId` increments on every open, including a reopen of the same
 *     source. The viewer keys its zoom reset to it, so a rapid second
 *     Alt-click starts at Fit instead of inheriting the previous pan.
 *   - `trigger` is the image element itself; the viewer restores focus to it
 *     on close (the node views give their `<img>` `tabIndex={-1}`).
 *
 * @coordinates-with services/assembly/bindHostSettings.ts — hostPopups binding
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx — renderer
 * @module stores/imageViewerStore
 */

import { create } from "zustand";

interface ImageViewerOpenRequest {
  /** The resolved source the document renders (asset URL or external URL). */
  src: string;
  /** Alt text announced for the image. */
  alt?: string;
  /** Element that opened the viewer; focus returns here on close. */
  trigger?: HTMLElement | null;
}

interface ImageViewerData {
  isOpen: boolean;
  src: string;
  alt: string;
  trigger: HTMLElement | null;
  /** Monotonic reopen token; reset zoom whenever it changes. */
  openId: number;
}

interface ImageViewerState extends ImageViewerData {
  open: (request: ImageViewerOpenRequest) => void;
  close: () => void;
}

const initialState: ImageViewerData = {
  isOpen: false,
  src: "",
  alt: "",
  trigger: null,
  openId: 0,
};

export const useImageViewerStore = create<ImageViewerState>((set) => ({
  ...initialState,
  open: (request) => {
    const src = typeof request.src === "string" ? request.src : "";
    if (src.trim() === "") return;
    set((state) => ({
      isOpen: true,
      src,
      alt: typeof request.alt === "string" ? request.alt : "",
      trigger: request.trigger ?? null,
      openId: state.openId + 1,
    }));
  },
  close: () =>
    set((state) => ({
      isOpen: false,
      src: "",
      alt: "",
      trigger: null,
      // Keep the counter monotonic so a later open still invalidates stale
      // effect work from the previous session.
      openId: state.openId,
    })),
}));
