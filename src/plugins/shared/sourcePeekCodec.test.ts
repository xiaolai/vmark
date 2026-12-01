// @vitest-environment node
import { expect, it, vi } from "vitest";
import { bindSourcePeekCodec, sourcePeekCodec } from "./sourcePeekCodec";

it("exposes the installed Markdown codec and can release it", () => {
  const codec = { getExpandedSourcePeekRange: vi.fn(), serializeSourcePeekRange: vi.fn(), applySourcePeekMarkdown: vi.fn() };
  expect(sourcePeekCodec()).toBeNull();
  bindSourcePeekCodec(codec);
  expect(sourcePeekCodec()).toBe(codec);
  bindSourcePeekCodec(null);
  expect(sourcePeekCodec()).toBeNull();
});
