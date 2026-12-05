/**
 * Image Chrome — bundles the two image surfaces mounted by the WYSIWYG editor:
 * the right-click context menu and the read-only viewer.
 *
 * Purpose: one mount in `TiptapEditor`, so adding a surface cannot keep growing
 * that file (the project keeps code files under ~300 lines). Both surfaces are
 * store-driven and render nothing while closed.
 *
 * @coordinates-with components/Editor/ImageContextMenu.tsx — context menu
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx — viewer
 * @module components/Editor/ImageViewer/ImageChrome
 */

import { ImageContextMenu } from "../ImageContextMenu";
import { ImageViewer } from "./ImageViewer";

interface ImageChromeProps {
  /** Context-menu action id, routed by `useImageContextMenu`. */
  onAction: (action: string) => void;
}

/** Right-click menu plus the read-only viewer, mounted together. */
export function ImageChrome({ onAction }: ImageChromeProps) {
  return (
    <>
      <ImageContextMenu onAction={onAction} />
      <ImageViewer />
    </>
  );
}
