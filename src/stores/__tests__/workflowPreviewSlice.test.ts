// @vitest-environment node
// Pure preview-slice transitions: run ownership (panel vs. genie) and the
// dismissal of a finished genie run.
import { describe, it, expect } from "vitest";
import {
  dismissRun,
  finishExecution,
  initialPreview,
  setExecution,
  type PreviewSlice,
} from "../workflowPreviewSlice";

const GENIE = { tabId: "tab-1", source: "name: g\n", kind: "genie" as const, title: "Tidy" };

describe("setExecution — run ownership", () => {
  it("a panel owner registers kind 'panel' with no title", () => {
    const s = setExecution(initialPreview, "e1", { tabId: "tab-1", source: "y" });
    expect(s.runTabId).toBe("tab-1");
    expect(s.runKind).toBe("panel");
    expect(s.runTitle).toBeNull();
  });

  it("a genie owner registers its kind and title with the run", () => {
    const s = setExecution(initialPreview, "e1", GENIE);
    expect(s).toMatchObject({
      executionId: "e1",
      runTabId: "tab-1",
      runSource: "name: g\n",
      runKind: "genie",
      runTitle: "Tidy",
    });
  });

  it("an unowned run carries no kind or title", () => {
    const s = setExecution(initialPreview, "e1");
    expect(s.runKind).toBeNull();
    expect(s.runTitle).toBeNull();
  });

  it("a refused start restores the displaced genie run's kind and title", () => {
    const finished = finishExecution(setExecution(initialPreview, "e1", GENIE), "e1", "completed");
    const pending = setExecution(finished, "e2", { tabId: "tab-2", source: "x" });
    expect(pending.runKind).toBe("panel");
    const rolledBack = setExecution(pending, null);
    expect(rolledBack).toMatchObject({
      lastExecutionId: "e1",
      runKind: "genie",
      runTitle: "Tidy",
      runTabId: "tab-1",
    });
  });
});

describe("dismissRun", () => {
  const finished = (): PreviewSlice =>
    finishExecution(setExecution(initialPreview, "e1", GENIE), "e1", "failed");

  it("clears the finished run it names", () => {
    const s = dismissRun(finished(), "e1");
    expect(s).toMatchObject({
      executionId: null,
      lastExecutionId: null,
      lastRunOutcome: null,
      runTabId: null,
      runSource: null,
      runKind: null,
      runTitle: null,
      stepStatuses: {},
    });
  });

  it("is a no-op (same reference) for a different run", () => {
    const s = finished();
    expect(dismissRun(s, "other")).toBe(s);
  });

  it("never dismisses a run that is still live", () => {
    const live = setExecution(initialPreview, "e1", GENIE);
    expect(dismissRun(live, "e1")).toBe(live);
  });

  it("is a no-op on the initial slice", () => {
    expect(dismissRun(initialPreview, "e1")).toBe(initialPreview);
  });
});
