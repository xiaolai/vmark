/**
 * Markdown conversion used by the inline Source Peek editor.
 * The host supplies its Markdown parser and serializer at startup.
 *
 * @module plugins/shared/sourcePeekCodec
 */

import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { MarkdownPipelineOptions } from "@/utils/markdownPipeline/types";

interface Range { from: number; to: number }

interface SourcePeekCodec {
  getExpandedSourcePeekRange(state: EditorState): Range;
  serializeSourcePeekRange(state: EditorState, range: Range, options: MarkdownPipelineOptions): string;
  applySourcePeekMarkdown(view: EditorView, range: Range, markdown: string, options: MarkdownPipelineOptions): boolean;
}

let codec: SourcePeekCodec | null = null;

export function bindSourcePeekCodec(binding: SourcePeekCodec | null): void {
  codec = binding;
}

export function sourcePeekCodec(): SourcePeekCodec | null {
  return codec;
}
