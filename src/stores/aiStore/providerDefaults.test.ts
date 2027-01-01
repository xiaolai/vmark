// @vitest-environment node
import { describe, it, expect } from "vitest";
import { DEFAULT_REST_PROVIDERS } from "./providerDefaults";

describe("DEFAULT_REST_PROVIDERS", () => {
  it("defaults Anthropic to the current replacement model", () => {
    const anthropic = DEFAULT_REST_PROVIDERS.find((p) => p.type === "anthropic");
    expect(anthropic?.model).toBe("claude-sonnet-5-5");
  });

  it("defaults OpenAI to the current replacement model", () => {
    const openai = DEFAULT_REST_PROVIDERS.find((p) => p.type === "openai");
    expect(openai?.model).toBe("gpt-6-luna");
  });

  it("defaults Google AI to the current replacement model", () => {
    const google = DEFAULT_REST_PROVIDERS.find((p) => p.type === "google-ai");
    expect(google?.model).toBe("gemini-3.6-flash");
  });

  it("omits retired and rerouted model IDs from every default", () => {
    const models = DEFAULT_REST_PROVIDERS.map((p) => p.model);
    for (const id of [
      "claude-sonnet-4-5-20250929",
      "gpt-4o",
      "gpt-4o-mini",
      "gpt-4.1",
      "gpt-4.1-mini",
      "gpt-4.1-nano",
      "gemini-2.0-flash",
      "gemini-2.5-flash",
      "gemini-2.5-pro",
    ]) {
      expect(models).not.toContain(id);
    }
  });
});
