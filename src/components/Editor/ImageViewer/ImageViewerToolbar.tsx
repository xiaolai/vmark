/**
 * Image Viewer toolbar — zoom presets (100/200/400 % and Fit) plus close.
 *
 * Purpose: keeps the viewer shell small and gives the preset row one owner.
 * The pressed preset is `aria-pressed`, styled by R6 state vocabulary.
 *
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx — owner
 * @module components/Editor/ImageViewer/ImageViewerToolbar
 */

import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { ZOOM_PRESETS, type ZoomPreset } from "@/utils/imageZoom";

interface ImageViewerToolbarProps {
  activePreset: ZoomPreset | null;
  onPreset: (preset: ZoomPreset) => void;
  onClose: () => void;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
}

/** Zoom preset row and the close control. */
export function ImageViewerToolbar({
  activePreset,
  onPreset,
  onClose,
  closeButtonRef,
}: ImageViewerToolbarProps) {
  const { t } = useTranslation("editor");

  return (
    <header className="image-viewer-toolbar">
      <div
        className="image-viewer-zooms"
        role="group"
        aria-label={t("imageViewer.zoomControls")}
      >
        {ZOOM_PRESETS.map((value) => (
          <button
            key={value}
            type="button"
            className="vm-btn image-viewer-zoom"
            aria-pressed={activePreset === value}
            onClick={() => onPreset(value)}
          >
            {value === "fit" ? t("imageViewer.fit") : `${value}%`}
          </button>
        ))}
      </div>
      <button
        ref={closeButtonRef}
        type="button"
        className="vm-icon-btn vm-icon-btn--sm"
        aria-label={t("imageViewer.close")}
        onClick={onClose}
      >
        <X size={16} aria-hidden />
      </button>
    </header>
  );
}
