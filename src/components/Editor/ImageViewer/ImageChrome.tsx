/**
 * Image Chrome — the WYSIWYG image context menu mounted by `TiptapEditor`.
 *
 * Purpose: one mount in `TiptapEditor`, so adding a WYSIWYG-only image surface
 * cannot keep growing that file (the project keeps code files under ~300 lines).
 * The read-only viewer is NOT here: Source mode has no Tiptap editor, so
 * `MarkdownEditorSurface` mounts one viewer for the whole document, shared by
 * both modes.
 *
 * @coordinates-with components/Editor/ImageContextMenu.tsx — context menu
 * @coordinates-with lib/formats/adapters/markdownSurface.tsx — the shared viewer mount
 * @module components/Editor/ImageViewer/ImageChrome
 */

import { ImageContextMenu } from "../ImageContextMenu";

interface ImageChromeProps {
  /** Context-menu action id, routed by `useImageContextMenu`. */
  onAction: (action: string) => void;
}

/** The WYSIWYG right-click menu; the viewer is mounted one level up. */
export function ImageChrome({ onAction }: ImageChromeProps) {
  return <ImageContextMenu onAction={onAction} />;
}
