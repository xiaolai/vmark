/**
 * The fit-to-width table layout, measured in a real engine (issues #1182, #1780)
 *
 * The declaration test beside this one can only prove the CSS says
 * `break-word` / `anywhere`; only a layout engine can prove the outcome. Two
 * claims are geometry:
 *
 * - the leftmost (label) column renders an ordinary word on ONE line, where
 *   `overflow-wrap: anywhere` used to starve the column until the word broke
 *   mid-word (#1780);
 * - a narrow, many-column table with a long token in a later column still
 *   fits its scroll wrapper, so the label-column fix does not undo the
 *   no-overflow guarantee that `anywhere` was chosen for (#1182).
 *
 * The DOM is mounted exactly as the editor nests it (`.tiptap-editor >
 * .table-scroll-wrapper > table`) for both fit scopes: the global setting
 * class on an ancestor, and the per-table toggle class on the wrapper.
 */
import "@/styles/index.css";
import "@/components/Editor/editor.css";
import { describe, it, expect, afterEach } from "vitest";

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const el of mounted.splice(0)) el.remove();
});

interface TableOptions {
  scope: "global" | "per-table";
  width: number;
  firstLabel: string;
  columnCount: number;
  longToken?: string;
}

/** Mount an editor-shaped table and return its wrapper and first body cell. */
function mountTable({
  scope,
  width,
  firstLabel,
  columnCount,
  longToken,
}: TableOptions): { wrapper: HTMLElement; firstCell: HTMLTableCellElement } {
  const root = document.createElement("div");
  if (scope === "global") root.className = "table-fit-to-width";

  const editor = document.createElement("div");
  editor.className = "tiptap-editor";

  const wrapper = document.createElement("div");
  wrapper.className =
    scope === "per-table"
      ? "table-scroll-wrapper table-fit-to-width"
      : "table-scroll-wrapper";
  // The wrapper is the table's containing block; pin it so the measurement
  // does not depend on the size of the headless browser window.
  wrapper.style.width = `${width}px`;

  const table = document.createElement("table");
  const head = document.createElement("tr");
  const bodyRow = document.createElement("tr");
  for (let column = 0; column < columnCount; column += 1) {
    const th = document.createElement("th");
    th.textContent =
      column === 0
        ? firstLabel
        : column === columnCount - 1 && longToken
          ? "Token"
          : `Header ${column}`;
    head.append(th);

    const td = document.createElement("td");
    td.textContent =
      column === 0
        ? firstLabel
        : column === columnCount - 1 && longToken
          ? longToken
          : "Body text that wraps inside its column.";
    bodyRow.append(td);
  }
  const thead = document.createElement("thead");
  thead.append(head);
  const tbody = document.createElement("tbody");
  tbody.append(bodyRow);
  table.append(thead, tbody);
  wrapper.append(table);
  editor.append(wrapper);
  root.append(editor);
  document.body.append(root);
  mounted.push(root);

  const firstCell = bodyRow.firstElementChild as HTMLTableCellElement;
  return { wrapper, firstCell };
}

/** Number of line boxes the element's text occupies. */
function lineCount(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getClientRects().length;
}

describe.each(["global", "per-table"] as const)(
  "fit-to-width table rendering (%s scope, real WebKit)",
  (scope) => {
    it("keeps an ordinary label word on one line", () => {
      const { firstCell } = mountTable({
        scope,
        width: 700,
        firstLabel: "Neurotransmitters",
        columnCount: 3,
      });
      expect(lineCount(firstCell)).toBe(1);
    });

    it("does not overflow a narrow table with a long token in a later column", () => {
      const token = `https://example.com/${"a".repeat(120)}`;
      const { wrapper } = mountTable({
        scope,
        width: 520,
        firstLabel: "A",
        columnCount: 6,
        longToken: token,
      });
      expect(wrapper.scrollWidth).toBeLessThanOrEqual(wrapper.clientWidth + 1);
      const tokenCell = wrapper.querySelectorAll("tbody td")[5];
      expect(lineCount(tokenCell)).toBeGreaterThan(1);
    });
  },
);
