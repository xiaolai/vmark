// @vitest-environment node
/**
 * Pins the pnpm patch that keeps HTML-label bounding boxes honest on WebView2.
 *
 * Mermaid measures an HTML label inside a temporary 1200x1200 foreignObject and
 * then shrinks the foreignObject to the measured size. WebView2 156 keeps
 * returning the OLD box from getBBox(), so `updateNodeBounds` lays the node out
 * against ~1290x1227 and dagre inflates flowchart spacing until edges collapse
 * into stubs (issue #1775). `patches/mermaid@12.3.0.patch` re-mounts the
 * foreignObject when the stale measurement still matches the pre-resize
 * attributes yet disagrees with the final box (which also catches labels
 * >= 600px, where the old 2x heuristic never fired).
 *
 * The patch is re-made by hand on every Mermaid bump (install fails until it
 * is), so this test names the two sites it must touch. It reads the installed
 * package because that is what the app imports — the patch file alone, or a
 * patch that no longer applies, proves nothing.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const packageRoot = path.dirname(require.resolve("mermaid/package.json"));

/** Marks the workaround in both `labelHelper` and `insertLabel`. */
const MARKER = "WebView2 156 can keep the pre-resize box";
const RE_MOUNT = "foreignObject.parentNode.appendChild(foreignObject)";
/** The gate compares the stale measurement with the PRE-RESIZE attributes. */
const PRE_WIDTH = "const preWidth = Number.parseFloat(dv.attr(\"width\"));";
const PRE_HEIGHT = "const preHeight = Number.parseFloat(dv.attr(\"height\"));";
const MATCHED_PRE = "const matchedPre =";
const DIFFERS_FINAL = "const differsFromFinal =";
const WIDTH_COMPARE = "Math.abs(measured.width - preWidth) <= 1";
const HEIGHT_COMPARE = "Math.abs(measured.height - preHeight) <= 1";

/** The chunks the app loads through `dist/mermaid.core.mjs`. */
function coreChunks(): { file: string; source: string }[] {
  const dir = path.join(packageRoot, "dist", "chunks", "mermaid.core");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => ({ file, source: readFileSync(path.join(dir, file), "utf8") }));
}

describe("the Mermaid stale-bbox patch (#1775)", () => {
  it("is applied to the installed Mermaid version", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(packageRoot, "package.json"), "utf8")
    ) as { version: string };
    expect(manifest.version).toBe("12.3.0");
  });

  it("re-mounts a stale foreignObject in both label helpers", () => {
    const patched = coreChunks().filter(({ source }) => source.includes(MARKER));
    expect(patched).toHaveLength(1);
    const source = patched[0]?.source ?? "";
    expect(source.split(MARKER)).toHaveLength(3);
    expect(source.split(RE_MOUNT)).toHaveLength(3);
  });

  it("gates the re-mount on the pre-resize box in both sites", () => {
    const source = coreChunks().find((chunk) => chunk.source.includes(MARKER))?.source ?? "";
    // Both label helpers capture the pre-resize attributes before shrinking.
    for (const marker of [PRE_WIDTH, PRE_HEIGHT, MATCHED_PRE, DIFFERS_FINAL]) {
      expect(source.split(marker)).toHaveLength(3);
    }
    expect(source).toContain(WIDTH_COMPARE);
    expect(source).toContain(HEIGHT_COMPARE);
    // jsdom and any engine without getBBox must fall through untouched.
    expect(source).toContain("return false;");
  });
});
