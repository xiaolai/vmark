// Audit 20260907 (#344/#345) — the print pipeline's building blocks, extracted
// from useExportOperations so each is testable on its own: inline the local
// images for a webview with no asset:// handler, wrap a body in the
// self-contained light-theme print document, and pick the editor whose HTML
// is printed live.
import { describe, expect, it, vi, beforeEach } from "vitest";

const {
  mockResolveResources,
  mockGetDocumentBaseDir,
  mockGetContainmentRoot,
  mockToastWarning,
} = vi.hoisted(() => ({
  mockResolveResources: vi.fn(),
  mockGetDocumentBaseDir: vi.fn(),
  mockGetContainmentRoot: vi.fn(),
  mockToastWarning: vi.fn(),
}));

vi.mock("../resourceResolver", () => ({
  resolveResources: (...args: unknown[]) => mockResolveResources(...args),
}));
vi.mock("../resourcePaths", () => ({
  getDocumentBaseDir: (...args: unknown[]) => mockGetDocumentBaseDir(...args),
  getExportContainmentRoot: (...args: unknown[]) => mockGetContainmentRoot(...args),
}));
vi.mock("@/services/ime/imeToast", () => ({
  imeToast: { warning: mockToastWarning, error: vi.fn(), success: vi.fn() },
}));
// Vitest's CSS handling turns the `?raw` stylesheet asset into an empty string
// (see pdfHtmlTemplate.test.ts), so the KaTeX asset itself — the boundary — is
// supplied with a recognisable rule. Every CSS builder below is the real one.
vi.mock("katex/dist/katex.min.css?raw", () => ({ default: ".katex{font:normal 1.21em KaTeX_Main}" }));
vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));

import { buildPrintHtml, prepareExportBody, renderPrintableHtml } from "../printDocument";
import { getEditorContentCSS } from "../htmlExportStyles";
import { getForceLightThemeCSS, getKatexCSS, getSharedContentCSS } from "../pdfHtmlTemplate";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const KATEX_RULE = ".katex{font:normal 1.21em KaTeX_Main}";

const report = (missing: unknown[] = []) => ({ resources: [], resolved: [], missing, totalSize: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetDocumentBaseDir.mockResolvedValue("/docs");
  mockGetContainmentRoot.mockResolvedValue("/docs");
  useWorkspaceStore.setState({ rootPath: null });
  // The live theme the snapshot reads off the document root.
  document.documentElement.style.setProperty("--bg-color", "#fafafa");
  mockResolveResources.mockImplementation((html: string) => Promise.resolve({ html, report: report() }));
});

// The wiring, asserted rather than assumed (#1433). Mocking the resolver
// means every test above stays green whether or not the workspace root ever
// reaches it — so these two pin the one thing those cannot see.
describe("workspace containment is actually wired through", () => {
  it("hands the OPEN workspace root to getExportContainmentRoot", async () => {
    useWorkspaceStore.setState({ rootPath: "/Users/test/project" });
    await prepareExportBody("<p>raw</p>", "/Users/test/project/notes/report.md");
    expect(mockGetContainmentRoot).toHaveBeenCalledWith(
      "/Users/test/project/notes/report.md",
      "/Users/test/project",
    );
  });

  it("passes the containment root through as `containWithin`, distinct from baseDir", async () => {
    // The two must not collapse: baseDir stays the document's folder so a
    // relative src still resolves from there.
    mockGetDocumentBaseDir.mockResolvedValue("/Users/test/project/notes");
    mockGetContainmentRoot.mockResolvedValue("/Users/test/project");
    await prepareExportBody("<p>raw</p>", "/Users/test/project/notes/report.md");
    expect(mockResolveResources).toHaveBeenCalledWith("<p>raw</p>", {
      baseDir: "/Users/test/project/notes",
      containWithin: "/Users/test/project",
      mode: "single",
    });
  });

  it("passes a null workspace root when none is open", async () => {
    await prepareExportBody("<p>raw</p>", "/docs/note.md");
    expect(mockGetContainmentRoot).toHaveBeenCalledWith("/docs/note.md", null);
  });
});

describe("prepareExportBody", () => {
  it("resolves against the document's directory in single (data-URI) mode", async () => {
    mockResolveResources.mockResolvedValueOnce({ html: "<p>resolved</p>", report: report() });
    const html = await prepareExportBody("<p>raw</p>", "/docs/note.md");
    expect(mockGetDocumentBaseDir).toHaveBeenCalledWith("/docs/note.md");
    expect(mockResolveResources).toHaveBeenCalledWith("<p>raw</p>", {
      baseDir: "/docs",
      containWithin: "/docs",
      mode: "single",
    });
    expect(html).toBe("<p>resolved</p>");
  });

  // Audit R2 (#690/#703): print, native PDF and copy-as-HTML all shipped raw
  // ProseMirror markup — only the folder export sanitized. It runs BEFORE
  // resolution, so an image inside a hidden preview placeholder is never
  // fetched (nor warned about) on its way to being deleted.
  it("strips editor artifacts BEFORE resources are resolved", async () => {
    await prepareExportBody(
      '<p>keep<br class="ProseMirror-trailingBreak"></p>' +
        '<div class="html-preview-block"><img src="asset://gone.png"></div>' +
        '<p contenteditable="true">text</p>',
      "/docs/note.md",
    );
    const sent = mockResolveResources.mock.calls[0][0] as string;
    expect(sent).not.toContain("ProseMirror-trailingBreak");
    expect(sent).not.toContain("html-preview-block");
    expect(sent).not.toContain("asset://gone.png");
    expect(sent).not.toContain("contenteditable");
    expect(sent).toContain("keep");
  });

  it("an unsaved document resolves against the null base dir", async () => {
    await prepareExportBody("<p>raw</p>", null);
    expect(mockGetDocumentBaseDir).toHaveBeenCalledWith(null);
  });

  it("raises one warning toast when images could not be embedded", async () => {
    mockResolveResources.mockResolvedValueOnce({
      html: "<p>x</p>",
      report: report([{ originalSrc: "a.png" }, { originalSrc: "b.png" }]),
    });
    await prepareExportBody("<p>x</p>", "/docs/note.md");
    expect(mockToastWarning).toHaveBeenCalledTimes(1);
  });
});

describe("renderPrintableHtml", () => {
  // The real off-screen render: the markdown's heading reaches the resolver,
  // already stripped of the editor's `sourceline` attribute.
  it("renders the markdown, then prepares its body", async () => {
    mockResolveResources.mockResolvedValueOnce({ html: "<p>inlined</p>", report: report() });
    const html = await renderPrintableHtml("# hi", "/docs/note.md");
    expect(mockResolveResources).toHaveBeenCalledTimes(1);
    const [sent, options] = mockResolveResources.mock.calls[0] as [string, unknown];
    expect(sent).toMatch(/<h1[^>]*>hi<\/h1>/);
    expect(sent).not.toContain("sourceline");
    expect(options).toEqual({ baseDir: "/docs", containWithin: "/docs", mode: "single" });
    expect(html).toBe("<p>inlined</p>");
  });
});

describe("buildPrintHtml", () => {
  // Issue #1808: in Chromium's print layout (WebView2 on Windows) the root
  // box is the page box, so percentage heights, min-height:100% or a hidden
  // overflow inherited from the editor shell can confine the document to one
  // page — the print preview then reports a nearly empty second page. The
  // print document must explicitly opt out of all three on html/body.
  it("resets html/body height and overflow so the whole document paginates (#1808)", async () => {
    const html = await buildPrintHtml("<p>body</p>");
    const root = html.match(/html\s*,\s*body\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(root).toMatch(/height:\s*auto/);
    expect(root).toMatch(/min-height:\s*(?:auto|0)/);
    expect(root).toMatch(/max-height:\s*none/);
    expect(root).toMatch(/overflow:\s*visible/);
  });

  it("wraps the body in a self-contained, light-theme document", async () => {
    const html = await buildPrintHtml("<p>body</p>");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    // The captured theme, the forced light theme, the editor content CSS and
    // the shared print CSS — each the real builder's output, never empty.
    expect(html).toContain("--bg-color: #fafafa;");
    for (const css of [getForceLightThemeCSS(), getEditorContentCSS(), getSharedContentCSS()]) {
      expect(css.trim()).not.toBe("");
      expect(html).toContain(css);
    }
    expect(html).toContain("@page { margin: 1.5cm; }");
    expect(html).toContain('<div class="export-surface-editor tiptap-editor">');
    expect(html).toContain("<p>body</p>");
  });

  // Audit 20260907 round 2: the shared CSS above depends on `details[open]`,
  // and Chromium/WebKit hide a COLLAPSED element's contents with
  // content-visibility, which no display override reaches. This builder
  // composed the CSS without ever running the markup step it needs, so a
  // collapsed section printed with its body missing — and paper cannot be
  // clicked open.
  it("forces every details element open, so its body reaches the page", async () => {
    const html = await buildPrintHtml("<details><summary>More</summary><p>hidden body</p></details>");
    expect(html).toContain("<details open>");
    expect(html).toContain("hidden body");
  });

  it("leaves an already-open details element untouched", async () => {
    const html = await buildPrintHtml('<details open class="x"><summary>More</summary></details>');
    expect(html).toContain('<details open class="x">');
  });
});

// Audit 20260907 round 3 (#694): the KaTeX stylesheet embeds its woff2 faces as
// base64, so it is the biggest thing this document can hold — and every print
// carried it, math or not. The folder export already made this call the same
// way, through the same predicate.
describe("buildPrintHtml — KaTeX rides along only when there is math", () => {
  it.each([
    '<p>rendered <span class="katex">x</span></p>',
    '<div class="math-block">x</div>',
    '<span class="math-inline">x</span>',
  ])("includes it for %s", async (body) => {
    expect(getKatexCSS()).toContain(KATEX_RULE);
    expect(await buildPrintHtml(body)).toContain(KATEX_RULE);
  });

  it("leaves it out of a document with no math", async () => {
    const html = await buildPrintHtml("<p>plain body</p>");
    expect(html).not.toContain(KATEX_RULE);
    // …and the rest of the document is unchanged.
    expect(html).toContain("<p>plain body</p>");
    expect(html).toContain(getSharedContentCSS());
  });
});
