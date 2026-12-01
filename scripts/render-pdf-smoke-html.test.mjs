/**
 * Self-test for `render-pdf-smoke-html.mjs` and its wiring into `pdf-smoke.yml`.
 *
 * Three things are pinned, each because its failure would be silent:
 *   - The renderer: the CLI really renders the shipped template, and every
 *     invariant `verifyRenderedDocument` claims to check does reject a
 *     document lacking it (a check that cannot fail guards nothing).
 *   - The path filter: every module the printed document is built from is in
 *     `pdf-smoke.yml`'s `pull_request.paths`. The set is DERIVED from the
 *     template's imports, not kept by hand, so a new import that is not in the
 *     filter fails here instead of leaving its edits unsmoked.
 *   - The steps: the workflow renders the file, feeds it to `pdf_smoke --html`,
 *     asserts every geometry's PASS lines, and uploads the result.
 *
 * @coordinates-with scripts/render-pdf-smoke-html.mjs
 * @coordinates-with .github/workflows/pdf-smoke.yml
 * @module scripts/render-pdf-smoke-html.test
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { SENTINEL, SMOKE_OPTIONS, fixtureBody, verifyRenderedDocument } from "./render-pdf-smoke-html.mjs";

const REPO = path.resolve(import.meta.dirname, "..");
const SCRIPT = "scripts/render-pdf-smoke-html.mjs";
const WORKFLOW = ".github/workflows/pdf-smoke.yml";
const ENTRIES = ["src/export/pdfHtmlTemplate.ts", "src/export/htmlExportStyles.ts"];
/** The six geometries `render_one.rs` renders, by transcript label. */
const LABELS = ["a4", "a4-landscape", "letter", "letter-landscape", "a5", "a5-landscape"];

/**
 * Imports that change the printed document only in a way this smoke cannot
 * see, so an edit to them need not run three native runners.
 */
const FILTER_EXEMPT = {
  // Read for the <title> alone, which no PDF page shows; it also pulls in the
  // settings store, whose every edit would otherwise run the PDF smoke.
  "src/i18n.ts": "title only",
};

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
}

/** Resolve one import specifier of `fromFile` to a repo path, or null for a package. */
function resolveImport(fromFile, spec) {
  const bare = spec.replace(/\?.*$/, "");
  let base;
  if (bare.startsWith("@/")) base = path.posix.join("src", bare.slice(2));
  else if (bare.startsWith(".")) base = path.posix.join(path.posix.dirname(fromFile), bare);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (/\.[a-z]+$/.test(candidate) && existsSync(path.join(REPO, candidate))) return candidate;
  }
  throw new Error(`${fromFile}: cannot resolve import "${spec}"`);
}

/**
 * Every source file the printed document is built from: the entries, every
 * module they reach through `src/export/`, and each file those import directly
 * (editor CSS, shared utils). Outside `src/export/` it does not recurse — a
 * util's own imports are that util's business, not the template's.
 */
function templateInputs() {
  const seen = new Set();
  const queue = [...ENTRIES];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.startsWith("src/export/") || !file.endsWith(".ts")) continue;
    const source = readFileSync(path.join(REPO, file), "utf8");
    for (const [, spec] of source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gm)) {
      const resolved = resolveImport(file, spec);
      if (resolved) queue.push(resolved);
    }
  }
  return [...seen].sort();
}

const workflow = parse(readFileSync(path.join(REPO, WORKFLOW), "utf8"));
const steps = workflow.jobs.smoke.steps;
const runText = steps.map((s) => s.run ?? "").join("\n");

describe("render-pdf-smoke-html CLI", () => {
  let dir;
  let html;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "pdf-smoke-html-"));
    const out = path.join(dir, "nested", "ts-template.html");
    const result = run([out]);
    expect(result.status, result.stderr).toBe(0);
    html = readFileSync(out, "utf8");
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("renders the shipped template into a document that passes every invariant", () => {
    expect(verifyRenderedDocument(html)).toEqual([]);
    expect(html).toContain("<title>Export PDF</title>");
  });

  it.each([
    ["no doctype", (h) => h.replace("<!DOCTYPE html>", ""), "<!DOCTYPE html>"],
    ["no @page size", (h) => h.replace(/size:\s*A4 portrait/, "size: auto"), "@page"],
    ["no fit bound", (h) => h.replaceAll(/max-block-size:\s*[\d.]+mm/g, "max-block-size: none"), "max-block-size"],
    ["fonts not inlined", (h) => h.replaceAll("data:font/woff2;base64,", "fonts/x.woff2#"), "woff2 data URIs"],
    ["relative font url", (h) => `${h}<style>@font-face{src:url(fonts/KaTeX.woff2)}</style>`, "relative fonts/"],
    ["no math", (h) => h.replaceAll('class="katex', 'class="nomath'), "KaTeX markup"],
    ["details collapsed", (h) => h.replaceAll("<details open", "<details"), "details block"],
    ["no print css", (h) => h.replaceAll(".export-surface-editor table", ".x table"), "print CSS"],
    ["no editor css", (h) => h.replaceAll("var(--table-border-color)", "red"), "editor CSS"],
    ["raw i18n key", (h) => h.replace("Export PDF", "dialog:pdfExport.title"), "i18n key"],
    ["placeholder leak", (h) => `${h}\${options.pageSize}`, "placeholder"],
    ["truncated", (h) => h.replaceAll(SENTINEL, ""), "sentinel"],
  ])("rejects a document with %s", (_name, mutate, fragment) => {
    const problems = verifyRenderedDocument(mutate(html));
    expect(problems.join("\n")).toContain(fragment);
  });

  it("rejects a non-string", () => {
    expect(verifyRenderedDocument(undefined)).not.toEqual([]);
  });

  it.each([[[]], [["a.html", "b.html"]], [["--html"]]])("exits 2 on the invocation %j", (args) => {
    const result = run(args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
  });
});

describe("the fixture", () => {
  const body = fixtureBody('<span class="katex-display">m</span>');

  it("feeds expandDetails a COLLAPSED block, so the open one proves it ran", () => {
    expect(body).toMatch(/<details class="details-block">/);
    expect(body).not.toMatch(/<details[^>]*\bopen\b/);
  });

  it("ends with the sentinel and carries the stored column widths print must undo", () => {
    expect(body.trimEnd().endsWith(`<p>${SENTINEL}</p>`)).toBe(true);
    expect(body).toContain('<col style="width:420px">');
  });

  it("uses the dialog's default geometry, which render_one.rs stamps against", () => {
    expect(SMOKE_OPTIONS).toMatchObject({ pageSize: "a4", orientation: "portrait", marginBottom: 25.4 });
    expect(Object.isFrozen(SMOKE_OPTIONS)).toBe(true);
  });
});

describe(`${WORKFLOW} wiring`, () => {
  const paths = workflow.on.pull_request.paths;

  it("derives a template input set that includes the modules it is known to read", () => {
    const inputs = templateInputs();
    for (const known of ["src/export/pdfPrintCss.ts", "src/export/pageSpec.ts", "src/components/Editor/editor.css"]) {
      expect(inputs).toContain(known);
    }
  });

  it("filters on every module the printed document is built from", () => {
    const missing = templateInputs().filter((f) => !(f in FILTER_EXEMPT) && !paths.includes(f));
    expect(missing, `add these to ${WORKFLOW} pull_request.paths`).toEqual([]);
  });

  it("filters on the renderer and its self-test", () => {
    expect(paths).toEqual(expect.arrayContaining([SCRIPT, "scripts/render-pdf-smoke-html.test.mjs"]));
  });

  it("names no exempt or nonexistent path in the filter", () => {
    for (const p of paths.filter((p) => !p.includes("*"))) {
      expect(existsSync(path.join(REPO, p)), p).toBe(true);
      expect(p in FILTER_EXEMPT, p).toBe(false);
    }
  });

  it("renders the template and hands that file to pdf_smoke --html", () => {
    expect(runText).toContain(`node ${SCRIPT} pdf-smoke-out/ts-template.html`);
    // Absolute, as the matrix step's out-dir is: the renderer refuses a
    // relative output path, failing every geometry.
    expect(runText).toContain('--html "$PWD/pdf-smoke-out/ts-template.html" "$PWD/pdf-smoke-out/ts-template-out"');
  });

  it("asserts both PASS lines for every geometry render_one.rs renders", () => {
    const assertStep = steps.find((s) => (s.run ?? "").includes("ts-template-transcript.log") && /grep/.test(s.run));
    expect(assertStep, "a step greps the template transcript").toBeDefined();
    for (const label of LABELS) expect(assertStep.run).toMatch(new RegExp(`\\b${label}\\b`));
    expect(assertStep.run).toContain("pageno PASS");
  });

  it("uploads the template's PDFs, source and transcript, failing on none", () => {
    const upload = steps.find((s) => String(s.uses ?? "").startsWith("actions/upload-artifact"));
    expect(upload.with.path).toContain("pdf-smoke-out/ts-template-out/*.pdf");
    expect(upload.with.path).toContain("pdf-smoke-out/ts-template.html");
    expect(upload.with.path).toContain("pdf-smoke-out/ts-template-transcript.log");
    expect(upload.with["if-no-files-found"]).toBe("error");
  });
});
