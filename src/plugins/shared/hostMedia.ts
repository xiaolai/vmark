/**
 * Purpose: the media resolver block media node views turn a document's `src`
 * into a loadable URL through, and the asset store pasted, dropped and
 * inserted media is copied into.
 *
 * An image, video or audio block holds the `src` the document wrote, often a
 * path relative to that document. What a relative path means — which
 * document, which directory, which paths are refused — is the app's
 * decision (`services/media/resolveMediaSrc.ts`), and a node view importing
 * that service drags the app's stores in behind it. So the node view asks
 * this seam, and the host binds the real resolver at startup.
 *
 * The default hands the `src` back UNCHANGED: a plugin lifted out of this
 * repo has no document directory to resolve against, and the page's own URL
 * resolution is the honest fallback.
 *
 * Copying media beside a document (`services/media/imageOperations.ts`,
 * `mediaOperations.ts`) is file-system work with the app's resize and
 * dedup rules. Unbound, every asset write REJECTS: there is no folder to
 * write into, and each caller already reports a failed copy or save.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @module plugins/shared/hostMedia
 */

import type { EditorView } from "@tiptap/pm/view";

/** How a node view resolves the media its document points at. */
export interface HostMedia {
  insertBlockImageNode: (view: EditorView, src: string, alt?: string) => void;
  insertBlockVideoNode: (view: EditorView, src: string) => void;
  insertBlockAudioNode: (view: EditorView, src: string) => void;
  /**
   * Resolve `src` to a URL an element can load.
   *
   * `logPrefix` names the caller in the host's warnings; `ownerTabId` is the
   * tab whose document wrote `src` (undefined: the caller has no owner to
   * offer). Rejections reach the caller.
   */
  resolveSrc: (src: string, logPrefix: string, ownerTabId: string | undefined) => Promise<string>;
  /** Write image bytes beside `documentPath`; resolves to the relative path to insert. */
  saveImageToAssets: (data: Uint8Array, filename: string, documentPath: string) => Promise<string>;
  /** Copy the image at `sourcePath` beside `documentPath`; resolves to its relative path. */
  copyImageToAssets: (sourcePath: string, documentPath: string) => Promise<string>;
  /** Write video/audio bytes beside `documentPath`; resolves to its relative path. */
  saveMediaToAssets: (data: Uint8Array, filename: string, documentPath: string) => Promise<string>;
  /** Copy the video/audio file at `sourcePath` beside `documentPath`; resolves to its relative path. */
  copyMediaToAssets: (sourcePath: string, documentPath: string) => Promise<string>;
}

/** Every asset write fails the same way when no host is bound. */
async function noAssetStore(): Promise<string> {
  throw new Error("hostMedia: no asset store bound");
}

/** No document to resolve against — let the page resolve the `src` itself. */
const DEFAULTS: HostMedia = {
  insertBlockImageNode: () => {},
  insertBlockVideoNode: () => {},
  insertBlockAudioNode: () => {},
  resolveSrc: async (src) => src,
  saveImageToAssets: noAssetStore,
  copyImageToAssets: noAssetStore,
  saveMediaToAssets: noAssetStore,
  copyMediaToAssets: noAssetStore,
};

let bound: HostMedia = DEFAULTS;

/** Bind the host's media resolver. Called once, at app startup. */
export function bindHostMedia(media: Partial<HostMedia>): void {
  bound = { ...DEFAULTS, ...media };
}

/** Restore defaults. Tests only. */
export function resetHostMedia(): void {
  bound = DEFAULTS;
}

/** The bound resolver, read through an accessor so it is never captured stale. */
export const hostMedia: HostMedia = {
  insertBlockImageNode: (...args) => bound.insertBlockImageNode(...args),
  insertBlockVideoNode: (...args) => bound.insertBlockVideoNode(...args),
  insertBlockAudioNode: (...args) => bound.insertBlockAudioNode(...args),
  resolveSrc: (src, logPrefix, ownerTabId) => bound.resolveSrc(src, logPrefix, ownerTabId),
  saveImageToAssets: (data, filename, documentPath) =>
    bound.saveImageToAssets(data, filename, documentPath),
  copyImageToAssets: (sourcePath, documentPath) => bound.copyImageToAssets(sourcePath, documentPath),
  saveMediaToAssets: (data, filename, documentPath) =>
    bound.saveMediaToAssets(data, filename, documentPath),
  copyMediaToAssets: (sourcePath, documentPath) => bound.copyMediaToAssets(sourcePath, documentPath),
};
