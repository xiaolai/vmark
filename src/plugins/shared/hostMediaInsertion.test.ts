// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { EditorView } from "@tiptap/pm/view";
import { bindHostMedia, hostMedia, resetHostMedia } from "./hostMedia";

describe("block media insertion", () => {
  it("forwards the editor, source and alt text through the current binding", () => {
    const view = {} as EditorView;
    const insertBlockImageNode = vi.fn();
    const insertBlockVideoNode = vi.fn();
    const insertBlockAudioNode = vi.fn();
    bindHostMedia({ insertBlockImageNode, insertBlockVideoNode, insertBlockAudioNode });
    try {
      hostMedia.insertBlockImageNode(view, "./图.png", "图");
      hostMedia.insertBlockAudioNode(view, "./audio.mp3");
      hostMedia.insertBlockVideoNode(view, "./video.mp4");
      expect(insertBlockImageNode).toHaveBeenCalledWith(view, "./图.png", "图");
      expect(insertBlockAudioNode).toHaveBeenCalledWith(view, "./audio.mp3");
      expect(insertBlockVideoNode).toHaveBeenCalledWith(view, "./video.mp4");
    } finally {
      resetHostMedia();
    }
  });
});
