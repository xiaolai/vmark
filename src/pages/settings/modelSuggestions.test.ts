// @vitest-environment node
import { describe, it, expect } from "vitest";
import { MODEL_SUGGESTIONS } from "./modelSuggestions";

const RETIRED_MODELS = [
  "claude-sonnet-4-5-20250929",
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
];

describe("MODEL_SUGGESTIONS", () => {
  it("offers the current Anthropic replacement", () => {
    expect(MODEL_SUGGESTIONS.anthropic).toContain("claude-sonnet-5-5");
  });

  it("offers the current OpenAI replacement", () => {
    expect(MODEL_SUGGESTIONS.openai).toContain("gpt-6-luna");
  });

  it("omits retired and retiring model IDs from every provider list", () => {
    const all = Object.values(MODEL_SUGGESTIONS).flat();
    for (const id of RETIRED_MODELS) {
      expect(all).not.toContain(id);
    }
  });
});
