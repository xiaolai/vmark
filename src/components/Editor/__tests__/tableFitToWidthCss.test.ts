// @vitest-environment node
// WI: issue #1182 — fit-to-width tables must distribute column widths by content
/**
 * Fit-to-width table layout regression tests (issue #1182)
 *
 * Fit-to-width mode pins the table to the editor width. It must do so with
 * the browser's AUTO table layout, which distributes column widths
 * proportionally to content. `table-layout: fixed` without a <colgroup>
 * divides columns EQUALLY regardless of content — short columns waste
 * space while long columns wrap into tall cells (the #1182 complaint).
 *
 * Under auto layout a cell's min-content width is set by its longest
 * unbreakable token (e.g. a URL), which could push the table past 100%.
 * `overflow-wrap: anywhere` is the spec-guaranteed way to let such tokens
 * break during intrinsic sizing (`overflow-wrap: break-word` does NOT
 * participate in min-content sizing), so the cells must carry it.
 *
 * `overflow-wrap: anywhere` also means a cell's min-content width is one
 * character, so auto layout starves the leftmost (label) column down to the
 * 3em floor and breaks ordinary words mid-word (issue #1780). The first
 * column therefore switches to `break-word` in BOTH fit scopes, which sizes
 * it by its longest word; `width: min-content` limits that column to the
 * longest word, so a multiword label wraps between words instead of taking
 * width from the content columns. The wrapper is a size container, and
 * `max-width: 50cqw` is the emergency cap: a token too long for half the
 * available width wraps instead of making the table scroll. Every other
 * column keeps the anywhere-wrap that prevents the #1182 overflow.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

const css = readFileSync("src/components/Editor/editor.css", "utf8");

/** Extract the declaration body of the rule for a given selector. */
function declarationsOf(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  expect(match, `rule for "${selector}" must exist`).not.toBeNull();
  return match![1];
}

const FIT_TABLE_SELECTORS = [
  // Global setting (Settings → Markdown → table fit to width)
  ".table-fit-to-width .tiptap-editor .table-scroll-wrapper table",
  // Per-table context-menu toggle
  ".tiptap-editor .table-scroll-wrapper.table-fit-to-width table",
];

const FIT_CELL_SELECTORS = [
  ".table-fit-to-width .tiptap-editor .table-scroll-wrapper td,\n.table-fit-to-width .tiptap-editor .table-scroll-wrapper th",
  ".tiptap-editor .table-scroll-wrapper.table-fit-to-width td,\n.tiptap-editor .table-scroll-wrapper.table-fit-to-width th",
];

const FIT_FIRST_CELL_SELECTORS = [
  ".table-fit-to-width .tiptap-editor .table-scroll-wrapper th:first-child,\n.table-fit-to-width .tiptap-editor .table-scroll-wrapper td:first-child",
  ".tiptap-editor .table-scroll-wrapper.table-fit-to-width th:first-child,\n.tiptap-editor .table-scroll-wrapper.table-fit-to-width td:first-child",
];

const FIT_WRAPPER_SELECTORS = [
  ".table-fit-to-width .tiptap-editor .table-scroll-wrapper,\n.tiptap-editor .table-scroll-wrapper.table-fit-to-width",
];

describe("fit-to-width table layout (issue #1182)", () => {
  it("never uses the equal-split fixed table layout anywhere in editor.css", () => {
    expect(css).not.toContain("table-layout: fixed");
  });

  it.each(FIT_TABLE_SELECTORS)("%s fills the editor width with auto layout", (selector) => {
    const body = declarationsOf(selector);
    expect(body).toContain("width: 100%");
    expect(body).toContain("table-layout: auto");
  });

  it.each(FIT_CELL_SELECTORS)(
    "cells break long tokens during intrinsic sizing (%s)",
    (selector) => {
      const body = declarationsOf(selector);
      expect(body).toContain("overflow-wrap: anywhere");
    },
  );

  it.each(FIT_FIRST_CELL_SELECTORS)(
    "the leftmost label column sizes to its longest word (%s)",
    (selector) => {
      const body = declarationsOf(selector);
      expect(body).toContain("overflow-wrap: break-word");
      expect(body).toContain("word-break: normal");
      expect(body).toContain("width: min-content");
      expect(body).toContain("max-width: 50cqw");
    },
  );

  it.each(FIT_WRAPPER_SELECTORS)(
    "the wrapper is the container the label cap is measured against (%s)",
    (selector) => {
      expect(declarationsOf(selector)).toContain("container-type: inline-size");
    },
  );
});
