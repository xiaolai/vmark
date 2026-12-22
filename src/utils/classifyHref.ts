/**
 * Purpose: classify a link's href into the three kinds the editor opens
 * differently — an in-document fragment, an external URI, or a file path.
 *
 * A leaf utility: the link popups decide which buttons to show from it, and
 * the app's opener (`services/navigation/linkOpen.ts`) routes the open by it,
 * so both sides read one classification.
 *
 *   - "fragment"  — `#anchor` (intra-document navigation)
 *   - "external"  — has a URI scheme like `https:`, `mailto:`, `file:`
 *   - "filepath"  — anything else, absolute or relative
 *
 * @coordinates-with services/navigation/linkOpen.ts — routes an open by kind
 * @module utils/classifyHref
 */

export type LinkKind = "fragment" | "external" | "filepath";

// Match a URI scheme: at least 2 alphanumeric chars before `:` so Windows
// drive letters (`C:`) are NOT classified as schemes.
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]+:/i;

/**
 * Classify an href into one of three buckets so the caller can route it to
 * the right open path.
 */
export function classifyHref(href: string): LinkKind {
  const trimmed = href.trim();
  if (!trimmed) return "filepath";
  if (trimmed.startsWith("#")) return "fragment";
  if (URI_SCHEME_RE.test(trimmed)) return "external";
  return "filepath";
}
