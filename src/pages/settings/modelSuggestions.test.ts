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
  "gemini-2.0-flash",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
];

describe("MODEL_SUGGESTIONS", () => {
  it("offers the current Anthropic replacement", () => {
    expect(MODEL_SUGGESTIONS.anthropic).toContain("claude-sonnet-5-5");
  });

  it("offers the current OpenAI replacement", () => {
    expect(MODEL_SUGGESTIONS.openai).toContain("gpt-6-luna");
  });

  it("offers the current Google AI replacements", () => {
    expect(MODEL_SUGGESTIONS["google-ai"]).toEqual([
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
    ]);
  });

  it("omits retired and rerouted model IDs from every provider list", () => {
    const all = Object.values(MODEL_SUGGESTIONS).flat();
    for (const id of RETIRED_MODELS) {
      expect(all).not.toContain(id);
    }
  });
});
