// @vitest-environment node
/**
 * Image viewer store — open/close state, empty-source refusal and reopen
 * tokens for the read-only image viewer.
 *
 * @coordinates-with stores/imageViewerStore.ts
 * @module stores/imageViewerStore.test
 */

import { beforeEach, describe, expect, it } from "vitest";
import { useImageViewerStore } from "./imageViewerStore";

const reset = () => useImageViewerStore.setState(useImageViewerStore.getInitialState(), true);

describe("useImageViewerStore", () => {
  beforeEach(reset);

  it("starts closed with no image", () => {
    const state = useImageViewerStore.getState();
    expect(state.isOpen).toBe(false);
    expect(state.src).toBe("");
    expect(state.alt).toBe("");
    expect(state.trigger).toBeNull();
    expect(state.openId).toBe(0);
  });

  it("opens with the source, alt text and trigger element", () => {
    const trigger = { focus: () => {} } as unknown as HTMLElement;
    useImageViewerStore.getState().open({ src: "asset://pic.png", alt: "图片説明", trigger });
    const state = useImageViewerStore.getState();
    expect(state.isOpen).toBe(true);
    expect(state.src).toBe("asset://pic.png");
    expect(state.alt).toBe("图片説明");
    expect(state.trigger).toBe(trigger);
  });

  it("defaults alt to an empty string and trigger to null", () => {
    useImageViewerStore.getState().open({ src: "https://example.com/a.png" });
    const state = useImageViewerStore.getState();
    expect(state.alt).toBe("");
    expect(state.trigger).toBeNull();
  });

  it.each([
    ["empty", ""],
    ["whitespace only", "   "],
    ["tab/newline only", "\n\t"],
  ])("stays inert for an %s source", (_label, src) => {
    useImageViewerStore.getState().open({ src, alt: "ignored" });
    expect(useImageViewerStore.getState().isOpen).toBe(false);
    expect(useImageViewerStore.getState().src).toBe("");
  });

  it("opens only once for a non-string source", () => {
    // Defensive: a plugin could hand a malformed request across the seam.
    useImageViewerStore.getState().open({ src: null as unknown as string, alt: "x" });
    expect(useImageViewerStore.getState().isOpen).toBe(false);
  });

  it("close clears the image and trigger but not the reopen counter", () => {
    useImageViewerStore.getState().open({ src: "a.png", alt: "a" });
    const openId = useImageViewerStore.getState().openId;
    useImageViewerStore.getState().close();
    const state = useImageViewerStore.getState();
    expect(state.isOpen).toBe(false);
    expect(state.src).toBe("");
    expect(state.alt).toBe("");
    expect(state.trigger).toBeNull();
    expect(state.openId).toBe(openId);
  });

  it("increments the reopen token on every open, even for the same image", () => {
    useImageViewerStore.getState().open({ src: "a.png" });
    const first = useImageViewerStore.getState().openId;
    useImageViewerStore.getState().open({ src: "a.png" });
    const second = useImageViewerStore.getState().openId;
    expect(first).toBe(1);
    expect(second).toBe(2);
  });

  it("rapid repeated opens keep the newest request", () => {
    for (let i = 0; i < 50; i++) {
      useImageViewerStore.getState().open({ src: `a${i}.png`, alt: `alt-${i}` });
    }
    expect(useImageViewerStore.getState().src).toBe("a49.png");
    expect(useImageViewerStore.getState().alt).toBe("alt-49");
    expect(useImageViewerStore.getState().openId).toBe(50);
  });
});
