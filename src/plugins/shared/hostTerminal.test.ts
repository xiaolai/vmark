// @vitest-environment node
// The terminal seam a code block's run button pastes through.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindHostTerminal, hostTerminal, resetHostTerminal } from "./hostTerminal";

afterEach(resetHostTerminal);

describe("hostTerminal", () => {
  it.each(["bash", "sh", "", null, undefined])(
    "runs no language (%j) until bound, so a standalone plugin shows no run button",
    (language) => {
      expect(hostTerminal.runsLanguage(language)).toBe(false);
    },
  );

  it("resolves a run as not-ok until bound", async () => {
    await expect(hostTerminal.run("ls", "bash")).resolves.toEqual({ ok: false });
  });

  it("hands the bound terminal the block and its language intact", async () => {
    const run = vi.fn(async () => ({ ok: true }));
    const runsLanguage = vi.fn((language: string | null | undefined) => language === "bash");
    bindHostTerminal({ run, runsLanguage });

    expect(hostTerminal.runsLanguage("bash")).toBe(true);
    expect(hostTerminal.runsLanguage("python")).toBe(false);
    await expect(hostTerminal.run("echo 你好\nls", "bash")).resolves.toEqual({ ok: true });
    expect(run.mock.calls).toEqual([["echo 你好\nls", "bash"]]);
  });

  it("lets a run's rejection reach the caller", async () => {
    bindHostTerminal({ run: async () => Promise.reject(new Error("disposed")) });

    await expect(hostTerminal.run("ls", "sh")).rejects.toThrow("disposed");
  });
});
