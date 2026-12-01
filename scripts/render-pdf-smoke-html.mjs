#!/usr/bin/env node
/**
 * Render the PDF exporter's REAL TypeScript template to an HTML file, so the
 * native PDF harness (`pdf_smoke --html`) prints what the app would print.
 *
 * Why this exists: `pdf-smoke.yml` exercises the three native backends
 * (WKWebView, WebView2, WebKitGTK), but its fixture matrix renders documents
 * built in Rust (`src-tauri/src/bin/pdf_smoke/fixtures.rs`). The stylesheet
 * and markup the shipped export sends — `buildPdfExportHtml` with its print
 * CSS, fit-to-page bounds, inlined KaTeX fonts and the bundled editor CSS —
 * never reached a real engine in CI, so a template change could break
 * pagination on one platform and every check would stay green.
 *
 * How: the template is a Vite module (`?raw` CSS, `?inline` woff2 fonts, `@/`
 * aliases), so it is loaded through Vite's SSR module loader with the repo's
 * own `vite.config.ts` — the same resolution the app build uses — rather than
 * a re-implementation that could drift from it. The document body is a fixed
 * fixture (headings, a wide table, long code, math, a collapsed details block,
 * CJK prose) chosen to hit the rules `pdfPrintCss.ts` exists for.
 *
 * The template imports the app's i18n module (for the document title), which
 * reads the settings store and sets `<html lang>` at import, so the loader runs
 * inside a jsdom window — the environment the app's own tests use — and the
 * `dialog` namespace is loaded before the template is called, so the title is
 * the English string and not its key.
 *
 * What it does not reproduce: the theme snapshot (`themeSnapshot.ts`) is read
 * from the live DOM, so it is empty here and the forced light palette plus the
 * primitive tokens supply every colour — which is also what a default export
 * prints. Markdown-to-HTML rendering is out of scope; the body is the HTML the
 * renderer would hand the template.
 *
 * Usage: node scripts/render-pdf-smoke-html.mjs <out.html>
 * Exit codes: 0 written and verified; 1 render or verification failed;
 * 2 bad invocation.
 *
 * @coordinates-with src/export/pdfHtmlTemplate.ts — the template rendered
 * @coordinates-with src-tauri/src/bin/pdf_smoke/render_one.rs — consumes the file
 * @coordinates-with .github/workflows/pdf-smoke.yml — runs this on each OS
 * @module scripts/render-pdf-smoke-html
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/isMainModule.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Text placed last in the body, so a truncated document is detectable. */
export const SENTINEL = "VMARK-TS-TEMPLATE-SENTINEL";

/**
 * The export dialog's defaults: A4 portrait, 25.4mm margins, 11pt. They match
 * `page_number_fixture.rs` (72pt margins, 9.35pt page numbers), which is what
 * `pdf_smoke --html` renders and stamps with.
 */
export const SMOKE_OPTIONS = Object.freeze({
  pageSize: "a4",
  orientation: "portrait",
  marginTop: 25.4,
  marginRight: 25.4,
  marginBottom: 25.4,
  marginLeft: 25.4,
  fontSize: 11,
  lineHeight: 1.6,
  cjkLetterSpacing: "0.05em",
  latinFont: "system",
  cjkFont: "system",
  useEditorTheme: false,
  pageNumberPosition: "bottom-center",
  pageNumberFormat: "plain",
  pageNumberSkipFirst: false,
});

/** One prose paragraph, repeated so the document spans several pages. */
const PARAGRAPH =
  "<p>The exporter prints this document on every platform the app ships on. " +
  "<strong>Strong text</strong>, <em>emphasis</em>, <code>inline code</code> and a " +
  '<a href="https://vmark.app">link</a> exercise the inline rules; the paragraph ' +
  "repeats so pagination, the outline and the stamped page numbers all have " +
  "more than one page to work with.</p>";

/**
 * The fixture body, given KaTeX's rendered markup for one display formula.
 * Each block is here for a rule in `pdfPrintCss.ts` or `exportOverrides.ts`.
 */
export function fixtureBody(displayMath) {
  const wideRow = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
  return [
    "<h1>PDF template smoke</h1>",
    PARAGRAPH,
    "<h2>A table wider than the page</h2>",
    // Stored ProseMirror column widths: the print CSS must neutralise them.
    '<div class="table-scroll-wrapper"><table><colgroup><col style="width:420px">' +
      '<col style="width:420px"><col style="width:420px"></colgroup>' +
      "<tr><th>Property</th><th>Authority</th><th>Orientation</th></tr>" +
      wideRow(["<code>ShouldPrintBackgrounds</code>", "Engine", "Portrait"]) +
      wideRow(["<code>print-color-adjust</code>", "CSS", "Landscape"]) +
      "</table></div>",
    "<h2>Code that must wrap, not clip</h2>",
    '<div class="code-block-wrapper"><pre><code class="language-rust">' +
      "let identifier = uuid::Uuid::new_v4().to_string() + &amp;format!(" +
      '"{}{}{}", errors.pdf.tempWriteFailed, std::env::temp_dir().display(), ' +
      '"a long token with no break opportunity in it at all");' +
      "</code></pre></div>",
    "<h2>Math</h2>",
    displayMath,
    "<h2>A collapsed details block</h2>",
    // Collapsed in the source; `expandDetails` must open it for paper.
    '<details class="details-block"><summary>Summary</summary>' +
      "<p>The body of a collapsed details block must still print.</p></details>",
    "<blockquote><p>A blockquote, kept whole across a page break where the engine allows.</p></blockquote>",
    "<h2>CJK prose</h2>",
    "<p>中文排版测试：标点、字距与换行都应当正确。日本語の組版も確認します。</p>",
    "<h3>Filler for pagination</h3>",
    ...Array.from({ length: 24 }, () => PARAGRAPH),
    `<p>${SENTINEL}</p>`,
  ].join("\n");
}

/**
 * Problems with a rendered document, as human-readable strings; empty when it
 * is fit to hand to `pdf_smoke --html`. Each check guards a way the render
 * could "succeed" while printing something other than the shipped template.
 */
export function verifyRenderedDocument(html) {
  const problems = [];
  const check = (ok, message) => {
    if (!ok) problems.push(message);
  };
  check(typeof html === "string" && html.startsWith("<!DOCTYPE html>"), "does not start with <!DOCTYPE html>");
  if (typeof html !== "string") return problems;
  // render_one.rs rewrites this rule per geometry; without it the page box and
  // the PageSpec could disagree, which no real export can produce.
  check(/@page\s*\{[^}]*size:\s*A4 portrait/.test(html), "no `@page { size: A4 portrait }` rule");
  check(/max-block-size:\s*[\d.]+mm/.test(html), "no fit-to-page `max-block-size` bound in mm");
  check(html.includes("data:font/woff2;base64,"), "KaTeX fonts are not inlined as woff2 data URIs");
  check(!/url\(\s*["']?fonts\//.test(html), "a KaTeX font still points at a relative fonts/ URL");
  check(html.includes('class="katex'), "no KaTeX markup in the body");
  check(/<details open\b/.test(html), "the collapsed details block was not expanded");
  check(html.includes(".export-surface-editor table"), "the shared print CSS is missing");
  check(html.includes("var(--table-border-color)"), "the bundled editor CSS is missing");
  check(!html.includes("dialog:pdfExport.title"), "the <title> is an unresolved i18n key");
  check(!html.includes("${"), "an unexpanded template placeholder leaked into the output");
  check(html.includes(SENTINEL), "the sentinel paragraph is missing (truncated body)");
  return problems;
}

/**
 * Install a jsdom window's globals for the app modules the template imports,
 * replacing any Node already defines (its own `localStorage` is a getter that
 * warns and has no backing file). Returns a function restoring the originals.
 */
async function installDomGlobals() {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
    url: "http://localhost/",
  });
  const names = ["window", "document", "navigator", "localStorage", "sessionStorage", "HTMLElement", "Node"];
  // Descriptors, not values: reading Node's storage getter is what warns.
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const name of names) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
  }
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    window.close();
  };
}

/** Render the template through Vite's SSR loader and return the HTML. */
export async function renderPdfSmokeHtml({ root = REPO } = {}) {
  const [{ createServer }, { default: katex }] = await Promise.all([import("vite"), import("katex")]);
  const uninstallDom = await installDomGlobals();
  const server = await createServer({
    root,
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const template = await server.ssrLoadModule("/src/export/pdfHtmlTemplate.ts");
    // Same module graph, so this is the instance the template reads the title
    // from; its namespaces load lazily and would otherwise answer with the key.
    const { default: i18n } = await server.ssrLoadModule("/src/i18n.ts");
    await i18n.loadNamespaces("dialog");
    const styles = await server.ssrLoadModule("/src/export/htmlExportStyles.ts");
    const displayMath = katex.renderToString(String.raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`, {
      displayMode: true,
      throwOnError: true,
    });
    return template.buildPdfExportHtml(fixtureBody(displayMath), "", styles.getEditorContentCSS(), {
      ...SMOKE_OPTIONS,
    });
  } finally {
    await server.close();
    uninstallDom();
  }
}

/** CLI entry: render, verify, write. Returns the process exit code. */
export async function main(argv) {
  if (argv.length !== 1 || argv[0].startsWith("-")) {
    console.error("usage: node scripts/render-pdf-smoke-html.mjs <out.html>");
    return 2;
  }
  const out = path.resolve(argv[0]);
  const html = await renderPdfSmokeHtml();
  const problems = verifyRenderedDocument(html);
  if (problems.length > 0) {
    console.error(`render-pdf-smoke-html: the rendered document is unfit:\n  - ${problems.join("\n  - ")}`);
    return 1;
  }
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`render-pdf-smoke-html: wrote ${out} (${Buffer.byteLength(html)} bytes)`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`render-pdf-smoke-html: ${err?.stack ?? String(err)}`);
      process.exit(1);
    },
  );
}
