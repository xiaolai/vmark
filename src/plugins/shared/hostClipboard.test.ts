// @vitest-environment node
// The clipboard seam the link adapters read a pasted URL through.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindHostClipboard, hostClipboard, resetHostClipboard } from "./hostClipboard";

afterEach(resetHostClipboard);

describe("hostClipboard", () => {
  it("has no URL to offer until bound", async () => {
    await expect(hostClipboard.readUrl()).resolves.toBeNull();
  });

  it("returns exactly what the bound reader found, null included", async () => {
    const readUrl = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("https://例子.测试/路径")
      .mockResolvedValueOnce(null);
    bindHostClipboard({ readUrl });

    await expect(hostClipboard.readUrl()).resolves.toBe("https://例子.测试/路径");
    await expect(hostClipboard.readUrl()).resolves.toBeNull();
  });

  it("reads the binding fresh, and reset restores the empty clipboard", async () => {
    const captured = hostClipboard.readUrl;
    bindHostClipboard({ readUrl: async () => "https://late.example/" });
    await expect(captured()).resolves.toBe("https://late.example/");

    resetHostClipboard();
    await expect(hostClipboard.readUrl()).resolves.toBeNull();
  });
});

describe("hostClipboard.readImagePath", () => {
  it("has no image path to offer until bound", async () => {
    await expect(hostClipboard.readImagePath()).resolves.toBeNull();
  });

  it("returns the bound reader's result intact, CJK path included", async () => {
    const found = {
      isImage: true,
      type: "homePath" as const,
      path: "~/图片/猫.png",
      needsCopy: true,
      originalText: "~/图片/猫.png",
      validated: true,
      resolvedPath: "/Users/me/图片/猫.png",
    };
    const readImagePath = vi.fn(async () => found);
    bindHostClipboard({ readImagePath });

    await expect(hostClipboard.readImagePath()).resolves.toBe(found);
    // Binding one member leaves the other at its default.
    await expect(hostClipboard.readUrl()).resolves.toBeNull();
  });
});
