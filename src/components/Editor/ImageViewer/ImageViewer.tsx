/**
 * Image Viewer — read-only modal for inspecting an image at up to 400%.
 *
 * Purpose: documents embed screenshots whose small text is unreadable at body
 * width. Alt/Option-click on a WYSIWYG image, or "View Image…" in the image
 * context menu, opens this modal: preset zoom, pointer-anchored wheel zoom,
 * drag to pan, and Esc / backdrop / close. It never touches the document,
 * selection or layout.
 *
 * Key decisions:
 *   - Rendered inside the editor tree (`TiptapEditor`), not `document.body`:
 *     project rule for editor chrome. `position: fixed` still fills the window.
 *   - Fit never upscales; opening defaults to Fit once natural dimensions are
 *     known, so a screenshot is immediately readable as a whole. Fit may fall
 *     below the wheel floor so an enormous image is not clipped.
 *   - The dialog is keyed by the store's `openId`, so a rapid reopen remounts
 *     it and starts at Fit instead of inheriting the previous pan. Resetting
 *     through a key keeps state out of an effect.
 *   - Focus moves to the close button, Tab/Shift+Tab wrap inside this
 *     `aria-modal` dialog, and focus returns to the triggering image on close.
 *     The node views make their `<img>` programmatically focusable
 *     (`tabIndex -1`) without adding it to the Tab order.
 *   - The wheel listener is native and non-passive: React's delegated wheel is
 *     passive in this app, and `preventDefault` must stop the page scrolling.
 *     Wheel zoom keeps the pointer anchor only while it leaves the image on
 *     screen; the pan bounds re-centre a fitting image otherwise.
 *   - Reduced motion is CSS-only; the global collapse in index.css owns it.
 *   - An image that fails to load keeps the dialog open with an alert and a
 *     working close path — never a throw.
 *   - Unmounting the viewer closes the store, so a tab switch cannot leave a
 *     stale modal bound to an image from another document.
 *
 * @coordinates-with utils/imageZoom.ts — zoom/pan arithmetic
 * @coordinates-with stores/imageViewerStore.ts — open/close state
 * @coordinates-with components/Editor/ImageViewer/ImageViewerToolbar.tsx — zoom row
 * @coordinates-with plugins/imageView/* — Alt-click entry points
 * @coordinates-with hooks/useImageContextMenu.ts — "View Image…" entry point
 * @module components/Editor/ImageViewer/ImageViewer
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import {
  fitScale,
  panBy,
  presetScale,
  wheelZoom,
  type Size,
  type ZoomPreset,
  type ZoomState,
} from "@/utils/imageZoom";
import { ImageViewerToolbar } from "./ImageViewerToolbar";
import { useImageViewerDialogFocus } from "./useImageViewerDialogFocus";
import "./ImageViewer.css";

const EMPTY_SIZE: Size = { width: 0, height: 0 };
const IDENTITY: ZoomState = { scale: 1, offsetX: 0, offsetY: 0 };
let mountedViewers = 0;

function measureStage(stage: HTMLElement | null): Size {
  if (!stage) return EMPTY_SIZE;
  const rect = stage.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/** Read-only image zoom viewer, mounted once per visible WYSIWYG editor. */
export function ImageViewer() {
  const isOpen = useImageViewerStore((s) => s.isOpen);
  const src = useImageViewerStore((s) => s.src);
  const alt = useImageViewerStore((s) => s.alt);
  const trigger = useImageViewerStore((s) => s.trigger);
  const openId = useImageViewerStore((s) => s.openId);
  const close = useCallback(() => {
    useImageViewerStore.getState().close();
  }, []);

  // Only close when the last mounted viewer leaves OR the opening trigger was
  // detached, so unmounting an inactive split pane keeps the active viewer open.
  useEffect(() => {
    mountedViewers += 1;
    return () => {
      mountedViewers -= 1;
      const state = useImageViewerStore.getState();
      if (!state.isOpen) return;
      if (mountedViewers === 0 || (state.trigger && !state.trigger.isConnected)) {
        state.close();
      }
    };
  }, []);

  if (!isOpen || !src) return null;
  return (
    <ImageViewerDialog
      key={openId}
      src={src}
      alt={alt}
      trigger={trigger}
      onClose={close}
    />
  );
}

interface ImageViewerDialogProps {
  src: string;
  alt: string;
  trigger: HTMLElement | null;
  onClose: () => void;
}

/** The open dialog. Remounted per open, so local state starts clean. */
function ImageViewerDialog({
  src,
  alt,
  trigger,
  onClose,
}: ImageViewerDialogProps) {
  const { t } = useTranslation("editor");
  const [zoom, setZoom] = useState<ZoomState>(IDENTITY);
  const [natural, setNatural] = useState<Size | null>(null);
  const [preset, setPreset] = useState<ZoomPreset | null>("fit");
  const [errored, setErrored] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  /** Adopt the image's natural size and fit it to the current stage. */
  const applyFit = useCallback((width: number, height: number) => {
    const size = { width, height };
    setNatural(size);
    setZoom({
      scale: fitScale(size, measureStage(stageRef.current)),
      offsetX: 0,
      offsetY: 0,
    });
    setPreset("fit");
  }, []);

  useImageViewerDialogFocus(trigger, dialogRef, closeRef, onClose);

  // Non-passive wheel: preventDefault must stop the document from scrolling.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const centre = {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
      setZoom((current) =>
        wheelZoom(
          current,
          event.deltaY,
          { x: event.clientX, y: event.clientY },
          centre,
          natural ?? EMPTY_SIZE,
          { width: rect.width, height: rect.height },
        ),
      );
      setPreset(null);
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [natural]);

  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) applyFit(img.naturalWidth, img.naturalHeight);
  }, [src, applyFit]);

  useEffect(() => {
    if (preset !== "fit" || !natural) return;
    const onResize = () => {
      setZoom({ scale: fitScale(natural, measureStage(stageRef.current)), offsetX: 0, offsetY: 0 });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [preset, natural]);
  const handleLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      setErrored(true);
      return;
    }
    setErrored(false);
    applyFit(img.naturalWidth, img.naturalHeight);
  };

  const applyPreset = (next: ZoomPreset) => {
    setZoom({
      scale: presetScale(next, natural ?? EMPTY_SIZE, measureStage(stageRef.current)),
      offsetX: 0,
      offsetY: 0,
    });
    setPreset(next);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: zoom.offsetX,
      offsetY: zoom.offsetY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start) return;
    setZoom(
      panBy(
        { scale: zoom.scale, offsetX: start.offsetX, offsetY: start.offsetY },
        event.clientX - start.x,
        event.clientY - start.y,
        natural ?? EMPTY_SIZE,
        measureStage(stageRef.current),
      ),
    );
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const transform = `translate(${zoom.offsetX}px, ${zoom.offsetY}px) scale(${zoom.scale})`;
  const imageStyle = natural
    ? {
        width: `${natural.width}px`,
        height: `${natural.height}px`,
        transform,
      }
    : { maxWidth: "100%", maxHeight: "100%", transform };

  return (
    <div className="vm-overlay vm-overlay--center image-viewer-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="vm-overlay__panel image-viewer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={t("imageViewer.dialogLabel")}
        onClick={(event) => event.stopPropagation()}
      >
        <ImageViewerToolbar
          activePreset={preset}
          onPreset={applyPreset}
          onClose={onClose}
          closeButtonRef={closeRef}
        />

        <div
          ref={stageRef}
          className="image-viewer-stage"
          data-testid="image-viewer-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          <img
            ref={imgRef}
            className="image-viewer-image"
            src={src}
            alt={alt}
            hidden={errored}
            draggable={false}
            style={imageStyle}
            onLoad={handleLoad}
            onError={() => setErrored(true)}
          />
          {errored && (
            <p className="image-viewer-error" role="alert">
              {t("imageViewer.loadError")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
