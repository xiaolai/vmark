// @vitest-environment node
// The media seam block media node views resolve their `src` through.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindHostMedia, hostMedia, resetHostMedia } from "./hostMedia";

afterEach(resetHostMedia);

describe("hostMedia", () => {
  it.each(["https://example.com/a.png", "./图片/b.png", ""])(
    "hands %j back unchanged until bound, so a standalone plugin lets the page resolve it",
    async (src) => {
      await expect(hostMedia.resolveSrc(src, "[Test]", "tab-1")).resolves.toBe(src);
    },
  );

  it("hands the bound resolver the src, the log prefix and the owning tab, intact", async () => {
    const resolveSrc = vi.fn(async (src: string) => `asset://${src}`);
    bindHostMedia({ resolveSrc });

    await expect(hostMedia.resolveSrc("./图片/b.png", "[BlockImageView]", "tab-2")).resolves.toBe(
      "asset://./图片/b.png",
    );
    await hostMedia.resolveSrc("a.mp3", "[BlockAudioView]", undefined);

    expect(resolveSrc.mock.calls).toEqual([
      ["./图片/b.png", "[BlockImageView]", "tab-2"],
      ["a.mp3", "[BlockAudioView]", undefined],
    ]);
  });

  it("lets the resolver's rejection reach the caller", async () => {
    bindHostMedia({ resolveSrc: async () => Promise.reject(new Error("denied")) });

    await expect(hostMedia.resolveSrc("x.png", "[T]", undefined)).rejects.toThrow("denied");
  });

  it("reads the binding fresh, and reset restores the pass-through", async () => {
    const captured = hostMedia.resolveSrc;
    bindHostMedia({ resolveSrc: async () => "resolved" });
    await expect(captured("x.png", "[T]", undefined)).resolves.toBe("resolved");

    resetHostMedia();
    await expect(hostMedia.resolveSrc("x.png", "[T]", undefined)).resolves.toBe("x.png");
  });
});

describe("hostMedia asset writes", () => {
  afterEach(resetHostMedia);

  it("rejects every asset write until bound, so the caller reports the failure", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await expect(hostMedia.saveImageToAssets(bytes, "a.png", "/d/doc.md")).rejects.toThrow(
      "no asset store bound",
    );
    await expect(hostMedia.copyImageToAssets("/p/a.png", "/d/doc.md")).rejects.toThrow(
      "no asset store bound",
    );
    await expect(hostMedia.saveMediaToAssets(bytes, "a.mp4", "/d/doc.md")).rejects.toThrow(
      "no asset store bound",
    );
    await expect(hostMedia.copyMediaToAssets("/p/a.mp3", "/d/doc.md")).rejects.toThrow(
      "no asset store bound",
    );
  });

  it("hands each bound writer its arguments intact and returns its relative path", async () => {
    const bytes = new Uint8Array([0]);
    const saveImageToAssets = vi.fn(async () => "./assets/images/图.png");
    const copyImageToAssets = vi.fn(async () => "./assets/images/b.png");
    const saveMediaToAssets = vi.fn(async () => "./assets/media/c.mp4");
    const copyMediaToAssets = vi.fn(async () => "./assets/media/d.mp3");
    bindHostMedia({ saveImageToAssets, copyImageToAssets, saveMediaToAssets, copyMediaToAssets });

    await expect(hostMedia.saveImageToAssets(bytes, "图.png", "/文档/a.md")).resolves.toBe(
      "./assets/images/图.png",
    );
    await expect(hostMedia.copyImageToAssets("/p/b.png", "/文档/a.md")).resolves.toBe(
      "./assets/images/b.png",
    );
    await expect(hostMedia.saveMediaToAssets(bytes, "c.mp4", "/文档/a.md")).resolves.toBe(
      "./assets/media/c.mp4",
    );
    await expect(hostMedia.copyMediaToAssets("/p/d.mp3", "/文档/a.md")).resolves.toBe(
      "./assets/media/d.mp3",
    );

    expect(saveImageToAssets.mock.calls).toEqual([[bytes, "图.png", "/文档/a.md"]]);
    expect(copyImageToAssets.mock.calls).toEqual([["/p/b.png", "/文档/a.md"]]);
    expect(saveMediaToAssets.mock.calls).toEqual([[bytes, "c.mp4", "/文档/a.md"]]);
    expect(copyMediaToAssets.mock.calls).toEqual([["/p/d.mp3", "/文档/a.md"]]);
  });
});
