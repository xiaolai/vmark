/**
 * Media Path Classification
 *
 * Decides what a media `src` written in Markdown IS — an external URL, an
 * absolute path, a resolvable relative path, or a source to refuse outright.
 *
 * What this module refuses, and why each refusal is real:
 *   - a URI SCHEME (`javascript:`, `file:`, `blob:`, `vmark-trusted://`, any
 *     custom one). Not inert: `file:` addresses the disk and a custom scheme
 *     addresses whatever this app registered for it.
 *   - a home-relative path (`~/…`), which no resolver here expands, so it
 *     would be joined onto the document directory as a literal `~` segment.
 *   - a path naming a DIRECTORY rather than a file — nothing can decode one.
 *   - a RESOLVED local path that is not a media file, or that lies in a
 *     credential store or system tree (`isPermittedMediaFile`). This is the
 *     constraint on the resolved path the paragraphs below call for: it holds
 *     for absolute sources and for relative ones after joining alike.
 *
 * What it deliberately does NOT refuse: a `..` segment (#1433).
 *
 * `..` used to be rejected as a "path traversal attack". It is not
 * one here, and the check was costing the common authoring layout —
 * `notes/report.md` referencing `../images/photo.png` — while buying no
 * containment at all, for a checkable reason: an ABSOLUTE path reaches every
 * file a `..` climb can, and the asset protocol scope — not the path syntax —
 * is what bounds them: `$HOME/**`,
 * `/Volumes/**`, `/mnt/**` and `/media/**` (`src-tauri/tauri.conf.json`; the
 * Windows overlay adds `C:`–`F:`), plus folders granted at runtime. Every file
 * a `..` path could reach inside that scope is equally reachable by writing its
 * absolute path, so the set of files a document can address is identical with
 * the check and without it. Removing it granted no capability that was not
 * already granted; it only stopped punishing the honest case.
 *
 * Three of VMark's own subsystems already agreed `..` is ordinary path syntax,
 * which is what made the renderer the outlier rather than the rule:
 * `utils/imagePathDetection.ts` classifies a pasted `../images/photo.jpg` as a
 * relative path and inserts it, and `lib/markdownLinkCheck/check.ts` resolves
 * `..` and reports the link as VALID. The renderer then drew a broken
 * placeholder for a link its own linter had just passed.
 *
 * Any constraint therefore has to judge the RESOLVED absolute path, for every
 * branch — which `isPermittedMediaFile` does. It refuses what no document
 * legitimately embeds (non-media, credential stores, system trees); it is not
 * a workspace boundary. Whether a document may embed an image from outside its
 * workspace is a separate product decision, and the answer today is yes.
 *
 * Known limitation: a local image with no extension no longer renders — the
 * gate cannot tell it from a credential file without reading it.
 *
 * @coordinates-with plugins/shared/mediaSecurityLocations.ts — the protected-location list
 * @coordinates-with services/media/resolveMediaSrc.ts — the block-media resolver
 * @coordinates-with plugins/imageView/resolveSrc.ts — the WYSIWYG node view resolver
 * @coordinates-with plugins/imagePreview/resolveSrc.ts — the Source-mode preview resolver
 * @module plugins/shared/mediaSecurity
 */

import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  fileExtension,
} from "@/utils/mediaExtensions";
import { imageViewWarn } from "@/utils/debug";
import { deniedMediaLocation } from "./mediaSecurityLocations";

/**
 * Does this source carry a URI SCHEME (`http:`, `javascript:`, `file:`, a
 * custom one)? RFC 3986 scheme grammar, case-insensitive.
 *
 * Split out of `isRelativePath` because the two questions have different
 * answers when a resolver cannot classify a source. A path it fails to resolve
 * is inert — the webview resolves it against the APP origin, so it can never
 * reach the filesystem — and the resolvers deliberately hand such a path back
 * unchanged. A SCHEME is not inert: `file:` addresses the disk and a custom
 * scheme addresses whatever this app registered for it, `vmark-trusted://`
 * included. Handing one back put it straight into an element's `src`.
 *
 * One definition, because all three media resolvers need exactly this test and
 * a fourth copy of the regex is how they would drift apart.
 */
export function hasUriScheme(src: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(src.trim());
}

/**
 * Does this path name a DIRECTORY rather than a file?
 *
 * A media `src` has to name a file. `.`, `..`, `../`, `assets/` and
 * `img/..` all resolve to a directory, which no image, audio or video loader
 * can decode — so they are refused as degenerate rather than turned into an
 * element that is guaranteed to break.
 *
 * This is the check that keeps "allow `..` as a segment" from also meaning
 * "accept a bare `..`": the difference is whether a filename follows.
 */
function namesDirectory(path: string): boolean {
  const last = path.replace(/\\/g, "/").split("/").pop() ?? "";
  return last === "" || last === "." || last === "..";
}

/**
 * Check if a path is a relative path this app can resolve to a media FILE.
 *
 * Relative means: no URI scheme, not absolute, not home-relative, not
 * degenerate (empty/whitespace), and it names a file rather than a directory.
 *
 * A `..` segment is ORDINARY here and is resolved against the document's
 * directory — see the module header for why refusing it protected nothing.
 */
export function isRelativePath(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  // Reject any URI scheme (case-insensitive): http:, javascript:, blob:, etc.
  if (hasUriScheme(trimmed)) return false;
  if (isAbsolutePath(trimmed)) return false;
  // Reject home-relative paths (~/) — no resolver here expands `~`, so this
  // would be joined on as a literal segment.
  if (trimmed.startsWith("~/") || trimmed === "~") return false;
  // Reject anything that names a directory, including a bare `.` or `..`.
  if (namesDirectory(trimmed)) return false;
  return true;
}

/**
 * Check if a path is an absolute local file path.
 */
export function isAbsolutePath(src: string): boolean {
  return src.startsWith("/") || /^[A-Za-z]:/.test(src);
}

/**
 * Check if a path is an external URL (http/https/data) or Tauri asset URL.
 */
export function isExternalUrl(src: string): boolean {
  return (
    src.startsWith("http://") ||
    src.startsWith("https://") ||
    src.startsWith("data:") ||
    src.startsWith("asset://") ||
    src.startsWith("tauri://")
  );
}

/**
 * The gate a resolver applies before joining a media path onto the document's
 * directory: may this source be resolved as a relative media file?
 *
 * Absolute paths are rejected HERE but not by the app — every resolver
 * gates them with `isPermittedMediaFile` on an earlier branch, because an
 * absolute path needs no document directory to resolve against. This
 * function's job is the relative branch alone.
 *
 * It does NOT reject `..`; see the module header for the measurement behind
 * that (#1433).
 */
export function validateImagePath(src: string): boolean {
  // Reject absolute paths — not because they are unsafe (the resolvers gate
  // them one branch earlier), but because they are not this branch's input.
  if (isAbsolutePath(src)) return false;

  return isRelativePath(src);
}

function isMediaExtension(ext: string): boolean {
  return (
    IMAGE_EXTENSIONS.includes(ext) ||
    VIDEO_EXTENSIONS.includes(ext) ||
    AUDIO_EXTENSIONS.includes(ext)
  );
}

/**
 * The gate on every RESOLVED local path, before it is handed to
 * `convertFileSrc`: may a document load this file as media?
 *
 * Permits a path only when it names a file (not a directory, `.` or `..`),
 * carries a previewable media extension (the shared `mediaExtensions.json`
 * list the Rust grant gate also reads), and lies outside a protected location
 * (`deniedMediaLocation`). Resolvers apply it to an absolute `src` AND to a
 * relative one after joining it onto the document's folder — `..` reaches the
 * same files, so gating one branch alone would gate nothing.
 */
export function isPermittedMediaFile(absolutePath: string): boolean {
  return (
    !namesDirectory(absolutePath) &&
    isMediaExtension(fileExtension(absolutePath)) &&
    deniedMediaLocation(absolutePath) === null
  );
}

/**
 * Sanitize and validate an image path.
 * Returns null if the path is invalid or malicious.
 */
export function sanitizeImagePath(src: string): string | null {
  if (!validateImagePath(src)) {
    imageViewWarn("Rejected suspicious image path:", src);
    return null;
  }
  return src;
}
