// WI-AL3.2 — jsdom with the WebKit focus model installed obeys the same focus facts measured in real WebKit: a click focuses nothing, a focused button that becomes disabled falls to the page with a focusout at the end of the next modelled frame (after its animation-frame callbacks) unless re-enabled first, a click elsewhere takes focus to the page with a focusout, focus() on a disabled button does nothing, and removing the focused element fires no focusout; a fact is marked pointer exactly when it clicks, so the in-app WKWebView runner skips only those
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// timer-isolation: intentional real timers — the model is a frame clock built on timers, held to the same facts the real-WebKit runner measures on real time; uninstall clears its pending frame.
import { useFocusFactHost } from "./focusFactHost";
import { FOCUS_FACTS, type FocusEngine } from "./focusFacts";
import { installWebKitFocusModel, mouseClick, nextFrame } from "./webkitFocusModel";

let uninstall: () => void = () => undefined;
beforeEach(() => {
  uninstall = installWebKitFocusModel();
});
afterEach(() => uninstall());

const engine: FocusEngine = {
  name: "jsdom with the WebKit focus model",
  // The model is of macOS WKWebView, the primary platform.
  clickFocusesButton: false,
  click: async (el) => mouseClick(el),
  settle: nextFrame,
};

/** The jsdom Window, which Document-impl calls for a focus fixup; Vitest exposes it as `window.frames`. */
function jsdomWindowInternals(): { _requestFocusFixup?: () => void } {
  const internals = (window as unknown as { frames?: { _requestFocusFixup?: () => void } }).frames;
  if (!internals) throw new Error("test setup: the jsdom Window internals are not reachable");
  return internals;
}

/** jsdom's native focus-fixup entry point, failing the test if it is absent. */
function nativeFocusFixup(): () => void {
  const fixup = jsdomWindowInternals()._requestFocusFixup;
  if (typeof fixup !== "function") throw new Error("test setup: jsdom's focus-fixup entry point is missing");
  return fixup;
}

// jsdom 31 runs its own focus fixup on a 60fps rendering tick. If it were
// active alongside this model, focus would move on jsdom's clock instead of
// the modelled frame, so these tests pin the suspension in both directions.
describe("jsdom's own focus fixup", () => {
  it("stays through jsdom's rendering tick and moves only on the modelled frame", async () => {
    const internals = jsdomWindowInternals();
    uninstall(); // drop the beforeEach installation
    const native = nativeFocusFixup();

    // Suppress the model's own timer so the wait below crosses jsdom's tick
    // alone: a disable normally schedules a modelled frame through this observer.
    class NoopMutationObserver {
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("MutationObserver", NoopMutationObserver);
    try {
      uninstall = installWebKitFocusModel();
      expect(internals._requestFocusFixup).not.toBe(native);

      const button = document.createElement("button");
      document.body.appendChild(button);
      button.focus();
      button.disabled = true;
      expect(document.activeElement).toBe(button);

      // Several of jsdom's own rendering ticks (1000/60 ms). While suspended
      // none of them may move focus; without the shim this is where jsdom
      // blurs the disabled button, before the modelled frame ever runs.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(document.activeElement).toBe(button);

      // The modelled frame is the only clock that moves it.
      await nextFrame();
      expect(document.activeElement).not.toBe(button);
      button.remove();
    } finally {
      vi.unstubAllGlobals();
    }

    uninstall();
    expect(internals._requestFocusFixup).toBe(native);

    uninstall = () => undefined; // afterEach: already uninstalled
  });

  it("moves focus off a disabled button on jsdom's own rendering tick when the model is not installed", async () => {
    uninstall();
    uninstall = () => undefined;
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    button.disabled = true;
    expect(document.activeElement).toBe(button);

    // Cross at least one jsdom rendering tick (1000/60 ms).
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).not.toBe(button);
    button.remove();
  });

  it("refuses to install when jsdom's focus-fixup entry point is missing", () => {
    const internals = jsdomWindowInternals();
    uninstall();
    const native = nativeFocusFixup();
    delete internals._requestFocusFixup;
    try {
      expect(() => installWebKitFocusModel()).toThrow(/focus-fixup entry point/);
    } finally {
      internals._requestFocusFixup = native;
      uninstall = () => undefined; // afterEach: never installed
    }
  });
});

describe(`focus facts (${engine.name})`, () => {
  useFocusFactHost();
  it.each(FOCUS_FACTS)("$name", (fact) => fact.run(engine));

  // The in-app runner skips exactly the facts marked `pointer`: an unmarked
  // fact that clicks would fail there, a marked one that does not would go unmeasured.
  it.each(FOCUS_FACTS)("$name is marked pointer exactly when it clicks", async (fact) => {
    let clicks = 0;
    await fact.run({ ...engine, click: async (el) => (clicks++, engine.click(el)) });
    expect({ pointer: fact.pointer === true }).toEqual({ pointer: clicks > 0 });
  });
});
