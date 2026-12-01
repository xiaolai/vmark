/**
 * Purpose: the link opener a plugin hands a document's link to.
 *
 * A plugin that renders the document's own markup — a diagram, an SVG —
 * holds `<a href>` elements the document wrote. Taking away their navigation
 * is the plugin's job (`utils/previewNavigation.ts`); OPENING the link is the
 * app's: a URL goes to the scheme-allowlisted OS opener, a file path to a
 * tab, resolved against the document it was written in. The plugin says which
 * link and which document, and the host decides what "open" means.
 *
 * Separate from `hostPopups`: those open editor chrome; this leaves the editor
 * for whatever the link names.
 *
 * The default is a NO-OP, as for the rest of the host chrome: a plugin lifted
 * out of this repo still prevents the navigation, it only has nowhere to send
 * the link.
 *
 * @coordinates-with services/assembly/bindHostServices.ts — the app's binding
 * @coordinates-with utils/previewNavigation.ts — the guard that hands links here
 * @module plugins/shared/hostLinks
 */

/** How a plugin opens a link the document wrote. */
export interface HostLinks {
  /**
   * Open `href`, written in the document at `sourcePath`.
   *
   * `sourcePath` is what a relative link resolves against; null is a real
   * answer — an untitled document has no path, and a relative link in it has
   * nothing to resolve against.
   */
  open: (href: string, sourcePath: string | null) => void;
  /**
   * Open `href` from an editor's own link UI, awaiting the open: a fragment
   * goes to `navigateToFragment` (null: nothing to navigate), a file path to
   * a tab, a URL to the scheme-allowlisted OS opener. Never rejects.
   */
  openTarget: (
    href: string,
    sourcePath: string | null,
    navigateToFragment: ((targetId: string) => boolean) | null,
  ) => Promise<void>;
  /**
   * Open an already-resolved absolute `path` in a tab of this window.
   * Rejections reach the caller, which owns the error notice.
   */
  openFileInCurrentWindow: (path: string) => Promise<void>;
  /**
   * Open an external URL through the scheme-allowlisted OS opener. Resolves
   * true when the open was attempted, false when the scheme was refused.
   */
  openExternal: (href: string) => Promise<boolean>;
  /**
   * Resolve a file-path `href` against the document at `sourcePath` and open
   * it in a tab. Resolves false when it cannot be resolved. Never rejects.
   */
  openFilepath: (href: string, sourcePath: string | null) => Promise<boolean>;
  /**
   * Open the absolute `absPath` as a tab of `windowLabel`, switching to the
   * tab when one already shows it. `reason` says why an open failed.
   */
  openFileInTab: (windowLabel: string, absPath: string) => Promise<FileTabOpenResult>;
}

/** What opening a file in a tab came to. */
interface FileTabOpenResult {
  ok: boolean;
  reason?: "missing" | "load-failed";
}

/** Nowhere to open a link — the plugin's guard still holds. */
const DEFAULTS: HostLinks = {
  open: () => {},
  openTarget: async () => {},
  openFileInCurrentWindow: async () => {},
  openExternal: async () => false,
  openFilepath: async () => false,
  openFileInTab: async () => ({ ok: false, reason: "load-failed" }),
};

let bound: HostLinks = DEFAULTS;

/** Bind the host's link opener. Called once, at app startup. */
export function bindHostLinks(links: Partial<HostLinks>): void {
  bound = { ...DEFAULTS, ...links };
}

/** Restore defaults. Tests only. */
export function resetHostLinks(): void {
  bound = DEFAULTS;
}

/** The bound opener, read through an accessor so it is never captured stale. */
export const hostLinks: HostLinks = {
  open: (href, sourcePath) => bound.open(href, sourcePath),
  openTarget: (href, sourcePath, navigateToFragment) =>
    bound.openTarget(href, sourcePath, navigateToFragment),
  openFileInCurrentWindow: (path) => bound.openFileInCurrentWindow(path),
  openExternal: (href) => bound.openExternal(href),
  openFilepath: (href, sourcePath) => bound.openFilepath(href, sourcePath),
  openFileInTab: (windowLabel, absPath) => bound.openFileInTab(windowLabel, absPath),
};
