// @vitest-environment node
// WI-RA24.1 — the link-opening seam a plugin hands a document's link to.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindHostLinks, hostLinks, resetHostLinks } from "./hostLinks";

afterEach(resetHostLinks);

describe("hostLinks", () => {
  it("is a no-op until bound, so a standalone plugin does not throw", () => {
    expect(() => hostLinks.open("https://example.com/", null)).not.toThrow();
  });

  it("hands the bound opener the href and the document it was written in, intact", () => {
    const open = vi.fn();
    bindHostLinks({ open });

    hostLinks.open("../笔记/第二章.md#小节", "/docs/第一章.md");
    hostLinks.open("", null);

    expect(open.mock.calls).toEqual([
      ["../笔记/第二章.md#小节", "/docs/第一章.md"],
      ["", null],
    ]);
  });

  it("reads the binding fresh, so a consumer that captured the seam early still reaches it", () => {
    const captured = hostLinks.open;
    const open = vi.fn();
    bindHostLinks({ open });

    captured("https://late.example/", null);

    expect(open).toHaveBeenCalledWith("https://late.example/", null);
  });

  it("hands openTarget the href, its document and the fragment navigator, intact", async () => {
    const openTarget = vi.fn(async () => {});
    const navigate = (id: string) => id === "小节";
    bindHostLinks({ openTarget });

    await hostLinks.openTarget("#小节", "/docs/第一章.md", navigate);
    await hostLinks.openTarget("", null, null);

    expect(openTarget.mock.calls).toEqual([
      ["#小节", "/docs/第一章.md", navigate],
      ["", null, null],
    ]);
  });

  it("hands openFileInCurrentWindow the resolved path, and lets its rejection reach the caller", async () => {
    const openFileInCurrentWindow = vi.fn(async (path: string) => {
      if (!path) throw new Error("no path");
    });
    bindHostLinks({ openFileInCurrentWindow });

    await hostLinks.openFileInCurrentWindow("/vault/笔记 one.md");
    await expect(hostLinks.openFileInCurrentWindow("")).rejects.toThrow("no path");

    expect(openFileInCurrentWindow.mock.calls).toEqual([["/vault/笔记 one.md"], [""]]);
  });

  it("resolves the async members to nothing until bound", async () => {
    await expect(hostLinks.openTarget("https://example.com/", null, null)).resolves.toBeUndefined();
    await expect(hostLinks.openFileInCurrentWindow("/a.md")).resolves.toBeUndefined();
  });

  it("opens nothing until bound, and says so", async () => {
    await expect(hostLinks.openExternal("https://example.com/")).resolves.toBe(false);
    await expect(hostLinks.openFilepath("./a.md", "/docs/b.md")).resolves.toBe(false);
    await expect(hostLinks.openFileInTab("main", "/docs/a.md")).resolves.toEqual({
      ok: false,
      reason: "load-failed",
    });
  });

  it("hands the bound openers their arguments intact and returns their answers", async () => {
    const openExternal = vi.fn(async (href: string) => href.startsWith("https:"));
    const openFilepath = vi.fn(async () => true);
    const openFileInTab = vi.fn(async () => ({ ok: false, reason: "missing" as const }));
    bindHostLinks({ openExternal, openFilepath, openFileInTab });

    await expect(hostLinks.openExternal("https://例子.测试/")).resolves.toBe(true);
    await expect(hostLinks.openExternal("smb://host/share")).resolves.toBe(false);
    await expect(hostLinks.openFilepath("../章节.md#小节", null)).resolves.toBe(true);
    await expect(hostLinks.openFileInTab("doc-1", "/仓库/a.yml")).resolves.toEqual({
      ok: false,
      reason: "missing",
    });

    expect(openFilepath.mock.calls).toEqual([["../章节.md#小节", null]]);
    expect(openFileInTab.mock.calls).toEqual([["doc-1", "/仓库/a.yml"]]);
  });

  it("reset restores the no-op", () => {
    const open = vi.fn();
    bindHostLinks({ open });
    resetHostLinks();

    hostLinks.open("https://example.com/", null);

    expect(open).not.toHaveBeenCalled();
  });
});
