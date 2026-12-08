/**
 * Go to Line jumps — Source moves the caret to the start of a line and
 * centers it; WYSIWYG selects the block whose `sourceLine` contains the
 * target. Neither path re-serializes the document.
 *
 * @coordinates-with services/editor/goToLineParse.ts — clamp to the document
 * @coordinates-with plugins/shared/sourceLineAttr.ts — the attribute this walk reads
 * @module services/editor/goToLineJump
 */

import { EditorView as CodeMirrorView } from "@codemirror/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView as ProseMirrorView } from "@tiptap/pm/view";
import { clampLine } from "./goToLineParse";

/** A block `sourceLine` written by the markdown loader: a positive integer. */
function sourceLineOf(node: ProseMirrorNode): number | null {
  if (!node.isBlock) return null;
  const value = node.attrs.sourceLine;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) return null;
  return value;
}

/**
 * Position of the block to select for `line`.
 *
 * Prefer the greatest `sourceLine` that is still `<= line` (the block that
 * contains it). On a tie, the later position wins — the inner block. When
 * the target is before every mapped line, use the earliest block that has
 * a source line. Returns null when the document has no usable `sourceLine`.
 */
export function findBlockForSourceLine(doc: ProseMirrorNode, line: number): number | null {
  let bestPos: number | null = null;
  let bestLine = -Infinity;
  let firstPos: number | null = null;
  let firstLine = Infinity;

  doc.descendants((node, pos) => {
    const sourceLine = sourceLineOf(node);
    if (sourceLine === null) return;
    if (sourceLine < firstLine || (sourceLine === firstLine && firstPos === null)) {
      firstLine = sourceLine;
      firstPos = pos;
    }
    const better =
      sourceLine <= line &&
      (sourceLine > bestLine || (sourceLine === bestLine && (bestPos === null || pos > bestPos)));
    if (better) {
      bestLine = sourceLine;
      bestPos = pos;
    }
  });

  return bestPos ?? firstPos;
}

/** Select `line` in a CodeMirror view, clamped to the document, centered. */
export function jumpSourceToLine(view: CodeMirrorView, line: number): void {
  const clamped = clampLine(line, view.state.doc.lines);
  const at = view.state.doc.line(clamped).from;
  view.dispatch({
    selection: { anchor: at },
    effects: CodeMirrorView.scrollIntoView(at, { y: "center" }),
  });
}

export type WysiwygJump = "jumped" | "unmapped";

/**
 * Select the block for `line` and scroll it into view. `unmapped` means the
 * document has no usable `sourceLine` and the selection was left untouched.
 */
export function jumpWysiwygToLine(view: ProseMirrorView, line: number): WysiwygJump {
  const pos = findBlockForSourceLine(view.state.doc, line);
  if (pos === null) return "unmapped";
  const node = view.state.doc.nodeAt(pos);
  if (!node) return "unmapped";
  const selection = NodeSelection.isSelectable(node)
    ? NodeSelection.create(view.state.doc, pos)
    : TextSelection.near(view.state.doc.resolve(pos));
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  return "jumped";
}
