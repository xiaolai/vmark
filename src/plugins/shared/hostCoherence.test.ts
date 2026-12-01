// @vitest-environment node
// The ledger seam an accepted AI suggestion is reported through.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindHostCoherence, hostCoherence, resetHostCoherence } from "./hostCoherence";

afterEach(resetHostCoherence);

const REPORT = {
  tabId: "tab-1",
  intentKind: "ai-suggestion",
  summary: "建议已接受",
  bufferWasDirty: true,
};

describe("hostCoherence", () => {
  it("records nothing and resolves until bound", async () => {
    await expect(hostCoherence.captureAiEdit(REPORT)).resolves.toBeUndefined();
  });

  it("hands the bound ledger the report intact", async () => {
    const captureAiEdit = vi.fn(async () => {});
    bindHostCoherence({ captureAiEdit });

    await hostCoherence.captureAiEdit(REPORT);

    expect(captureAiEdit.mock.calls).toEqual([[REPORT]]);
  });

  it("lets the ledger's rejection reach the caller, and reset restores the no-op", async () => {
    bindHostCoherence({ captureAiEdit: async () => Promise.reject(new Error("ipc down")) });
    await expect(hostCoherence.captureAiEdit(REPORT)).rejects.toThrow("ipc down");

    resetHostCoherence();
    await expect(hostCoherence.captureAiEdit(REPORT)).resolves.toBeUndefined();
  });
});
