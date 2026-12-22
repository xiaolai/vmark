// @vitest-environment node
// Href classification: which of the three open paths a link takes.
import { describe, it, expect } from "vitest";
import { classifyHref } from "./classifyHref";

describe("classifyHref", () => {
  it("classifies fragment-only as 'fragment'", () => {
    expect(classifyHref("#section")).toBe("fragment");
    expect(classifyHref("#")).toBe("fragment");
  });

  it("classifies http/https URLs as 'external'", () => {
    expect(classifyHref("http://example.com")).toBe("external");
    expect(classifyHref("https://example.com/path?q=1#x")).toBe("external");
  });

  it("classifies mailto/tel/file URIs as 'external'", () => {
    expect(classifyHref("mailto:user@example.com")).toBe("external");
    expect(classifyHref("tel:+1234567890")).toBe("external");
    expect(classifyHref("file:///etc/hosts")).toBe("external");
  });

  it("classifies relative paths as 'filepath'", () => {
    expect(classifyHref("../foo.md")).toBe("filepath");
    expect(classifyHref("./bar.md")).toBe("filepath");
    expect(classifyHref("baz.md")).toBe("filepath");
    expect(classifyHref("../appendix/cards.md#bern")).toBe("filepath");
  });

  it("classifies POSIX absolute paths as 'filepath'", () => {
    expect(classifyHref("/repo/docs/foo.md")).toBe("filepath");
  });

  it("classifies a Windows-style drive letter as 'filepath' (not external)", () => {
    // `C:` has only one char before the colon, so it must NOT match a URI scheme.
    expect(classifyHref("C:/Users/me/foo.md")).toBe("filepath");
  });

  it("treats empty href as 'filepath' (caller filters empties separately)", () => {
    expect(classifyHref("")).toBe("filepath");
  });

  it("classifies CJK file paths and fragments by shape, not script", () => {
    expect(classifyHref("./笔记/第一章.md")).toBe("filepath");
    expect(classifyHref("#标题")).toBe("fragment");
  });

  it("trims surrounding whitespace before classifying schemes and fragments", () => {
    expect(classifyHref("  javascript:alert(1)")).toBe("external");
    expect(classifyHref("\t https://example.com  ")).toBe("external");
    expect(classifyHref("  #section  ")).toBe("fragment");
    expect(classifyHref("   ")).toBe("filepath");
  });
});
