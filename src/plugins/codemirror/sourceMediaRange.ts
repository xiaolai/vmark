/**
 * Source Media Range — find the media markdown under a Source-mode position.
 *
 * Purpose: the floating preview needs the image/video/audio markdown range at
 * the cursor or pointer. Kept out of the view plugin so the detection rules
 * (and the title/angle-bracket syntax they accept) can be read on their own.
 *
 * Key decisions:
 *   - `data:image/` URLs are always images; any other path needs a recognized
 *     media extension, so ordinary links and non-media files are skipped.
 *   - Scans only the line at `pos` — the syntax never spans lines.
 *
 * @coordinates-with codemirror/sourceImagePreview.ts — the preview plugin
 * @coordinates-with utils/mediaPathDetection.ts — extension classification
 * @module plugins/codemirror/sourceMediaRange
 */

import type { EditorView } from "@codemirror/view";
import { getMediaType } from "@/utils/mediaPathDetection";

/** Media type for preview rendering. */
export type MediaType = "image" | "video" | "audio";

/** A media markdown range and the data the preview needs. */
export interface MediaRange {
  /** Start position of full image markdown (from ![) */
  from: number;
  /** End position of full image markdown (to `)`) */
  to: number;
  /** The media path/URL */
  path: string;
  /** The alt text */
  alt: string;
  /** Detected media type */
  type: MediaType;
}

/**
 * Find media markdown at a document position.
 * Detects: ![alt](path) or ![alt](path "title") or ![alt](<path with spaces>)
 *
 * Returns null if the position is outside image markdown or the path has no
 * recognized media extension (non-media links are skipped).
 */
export function findMediaAtCursor(view: EditorView, pos: number): MediaRange | null {
  const doc = view.state.doc;
  const line = doc.lineAt(pos);
  const lineText = line.text;
  const lineStart = line.from;

  // Regex to match image syntax:
  // - ![alt](path) or ![alt](path "title")
  // - ![alt](<path with spaces>) - angle bracket syntax
  // Captures: [1] = alt, [2] = angle bracket path, [3] = regular path
  const imageRegex = /!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s"]+))(?:\s+"[^"]*")?\)/g;

  let match;
  while ((match = imageRegex.exec(lineText)) !== null) {
    const matchStart = lineStart + match.index;
    const matchEnd = matchStart + match[0].length;

    // Check if pos is inside this image markdown
    if (pos >= matchStart && pos < matchEnd) {
      const alt = match[1];
      // Group 2 is angle-bracket path, Group 3 is regular path
      const path = match[2] || match[3];

      // data:image/ URLs are always treated as image
      if (path.startsWith("data:image/")) {
        return { from: matchStart, to: matchEnd, path, alt, type: "image" };
      }

      // Detect media type — skip paths with no recognized extension
      const mediaType = getMediaType(path);
      if (!mediaType) continue;

      return {
        from: matchStart,
        to: matchEnd,
        path,
        alt,
        type: mediaType,
      };
    }
  }

  return null;
}
