// #1848 — the default for markdown.htmlRenderingMode changed from "hidden" to
// "sanitized" in #618, but installs that had already persisted "hidden" kept
// it forever. Older blobs whose hidden came from the old default are migrated;
// an explicit choice of Hidden is preserved.
//
// Each `launch()` is a fresh module graph, like the link-protocol tests: the
// real store hydrates through the same versioned `migrate` and `merge` the app
// runs at startup.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "vmark-settings";
const seed = (state: unknown, version: number) =>
  localStorage.setItem(KEY, JSON.stringify({ state, version }));

async function launch() {
  vi.resetModules();
  const store = await import("@/stores/settingsStore");
  const settings = store.useSettingsStore;
  return {
    settings,
    version: settings.persist.getOptions().version ?? 0,
    mode: () => settings.getState().markdown.htmlRenderingMode,
    markdown: () => settings.getState().markdown,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("htmlRenderingMode default migration (#1848)", () => {
  it.each([0, 1, 2])("migrates an old-version persisted 'hidden' (v%s) to sanitized", async (oldVersion) => {
    seed({ markdown: { htmlRenderingMode: "hidden" } }, oldVersion);

    const app = await launch();

    expect(app.mode()).toBe("sanitized");
  });

  it("leaves other persisted modes untouched", async () => {
    for (const mode of ["sanitized", "sanitizedWithStyles"]) {
      seed({ markdown: { htmlRenderingMode: mode } }, 2);
      expect((await launch()).mode()).toBe(mode);
    }
  });

  it("preserves an explicit post-change choice of hidden recorded in the blob", async () => {
    seed({ markdown: { htmlRenderingMode: "hidden", htmlRenderingModeExplicit: true } }, 2);

    const app = await launch();

    expect(app.mode()).toBe("hidden");
  });

  it("preserves a hidden choice made at the current schema version", async () => {
    const { version } = await launch();
    seed({ markdown: { htmlRenderingMode: "hidden" } }, version);

    const app = await launch();

    expect(app.mode()).toBe("hidden");
    expect(version).toBeGreaterThan(2);
  });

  it("marks a user's choice through updateMarkdownSetting so it survives restarts", async () => {
    const first = await launch();
    first.settings.getState().updateMarkdownSetting("htmlRenderingMode", "hidden");
    expect(first.markdown().htmlRenderingModeExplicit).toBe(true);

    const restarted = await launch();
    expect(restarted.mode()).toBe("hidden");
    expect(restarted.markdown().htmlRenderingModeExplicit).toBe(true);
  });

  it("does not treat a non-boolean explicit marker as a user choice", async () => {
    seed({ markdown: { htmlRenderingMode: "hidden", htmlRenderingModeExplicit: "yes" } }, 2);

    expect((await launch()).mode()).toBe("sanitized");
  });

  it("tolerates a missing or malformed markdown section", async () => {
    for (const state of [{}, { markdown: "evil" }, { markdown: null }, { markdown: [] }]) {
      seed(state, 2);
      expect((await launch()).mode()).toBe("sanitized");
    }
  });

  it("is idempotent across restarts", async () => {
    seed({ markdown: { htmlRenderingMode: "hidden" } }, 2);

    const first = await launch();
    expect(first.mode()).toBe("sanitized");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null").version).toBe(first.version);
    const afterFirst = localStorage.getItem(KEY);

    const second = await launch();
    expect(second.mode()).toBe("sanitized");
    // Re-running the migration never changes what was already written.
    expect(localStorage.getItem(KEY)).toBe(afterFirst);
  });
});
