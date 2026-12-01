// WI-0.3 — genie workflow execution-id race (C2)
//
// Proves race *closure*, not just call order: step-update / complete events
// that arrive BEFORE the run_workflow invoke promise resolves must be
// attributed to the execution (not dropped, not wiped), and the workflow must
// not get stuck in a fake "running" state.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { GenieDefinition } from "@/types/aiGenies";

// listen() captured by event name so we can drive the real workflow listeners.
const listeners = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return Promise.resolve(() => listeners.delete(name));
  }),
}));

// run_workflow stays pending until the test settles it, so events (or a second
// invocation) can race ahead. One entry per call, in call order.
const runs: Array<{ resolve: (id: string) => void; reject: (err: unknown) => void }> = [];
const mockInvoke = vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>((cmd) => {
  if (cmd === "run_workflow") {
    return new Promise<string>((resolve, reject) => {
      runs.push({ resolve, reject });
    });
  }
  return Promise.resolve();
});

/** Flush the async chain (ensureProvider + dynamic imports) until `done` holds. */
async function flushUntil(done: () => boolean): Promise<void> {
  for (let i = 0; i < 30 && !done(); i++) await Promise.resolve();
}
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...(args as [string])),
}));

vi.mock("@/services/ime/imeToast", () => ({
  imeToast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock("@/utils/debug", () => ({ genieWarn: vi.fn() }));

import { imeToast } from "@/services/ime/imeToast";
import { useGenieInvocation } from "../useGenieInvocation";
import { useWorkflowEventLifecycle } from "../useWorkflowExecution";
import { resetWorkflowEvents } from "@/services/workflow/workflowRunEvents";
import { useWorkflowStore } from "@/stores/workflowStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useAiProviderStore } from "@/stores/aiStore";
import { useUIStore } from "@/stores/uiStore";
import { useTabStore } from "@/stores/tabStore";
import { currentCapturePolicy } from "@/services/coherence/capturePolicy";

function workflowGenie(): GenieDefinition {
  return {
    kind: "workflow",
    template: "name: test\non: manual\njobs: {}\n",
    metadata: { name: "WF", scope: "document" },
  } as unknown as GenieDefinition;
}

describe("useGenieInvocation — workflow execution-id race (WI-0.3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    runs.length = 0;
    resetWorkflowEvents();
    useWorkflowStore.getState().setExecution(null);
    useWorkspaceStore.setState({ rootPath: "/ws" } as never);
    useUIStore.setState({ sourceMode: false } as never);
    useTabStore.setState({ activeTabId: { main: "tab-1" } } as never);
    useAiProviderStore.setState({
      activeProvider: "openai",
      restProviders: [
        { type: "openai", name: "OpenAI", apiKey: "sk", model: "gpt-4", endpoint: null } as never,
      ],
      cliProviders: [],
      ensureProvider: vi.fn(async () => true),
    } as never);
  });

  it("attributes early step/complete events and never gets stuck running", async () => {
    // Mount the window's real event owner (the approval dialog, in the app).
    renderHook(() => useWorkflowEventLifecycle());
    const { result } = renderHook(() => useGenieInvocation());

    let invocation!: Promise<void>;
    await act(async () => {
      invocation = result.current.invokeGenie(workflowGenie());
      // run_workflow has been invoked — but it stays pending.
      await flushUntil(() => runs.length === 1);
    });

    // The execution id is registered BEFORE invoke resolves.
    const id = useWorkflowStore.getState().preview.executionId;
    expect(id).not.toBeNull();

    // ...and it is the same id passed to run_workflow.
    const runCall = mockInvoke.mock.calls.find((c) => c[0] === "run_workflow");
    expect((runCall?.[1] as { executionId?: string })?.executionId).toBe(id);
    // WI-LX1.4 — the capture-on-save setting travels with the run.
    expect((runCall?.[1] as { capturePolicy?: string })?.capturePolicy).toBe(
      currentCapturePolicy(),
    );

    // A step-update arrives while invoke is still pending, via the real
    // listener. With the id already registered it is attributed (not dropped).
    act(() => {
      listeners.get("workflow:step-update")?.({
        payload: { executionId: id, stepId: "s1", status: "success" },
      });
    });
    expect(useWorkflowStore.getState().preview.stepStatuses.s1).toBeDefined();

    // A complete event (also pre-invoke-resolution) drives a terminal state.
    act(() => {
      listeners.get("workflow:complete")?.({
        payload: { executionId: id, status: "completed" },
      });
    });
    expect(useWorkflowStore.getState().preview.executionId).toBeNull();

    // Now the invoke resolves — it must NOT resurrect a fake "running" state.
    await act(async () => {
      runs[0]?.resolve(id as string);
      await invocation;
    });
    expect(useWorkflowStore.getState().preview.executionId).toBeNull();
  });

  // Audit #728 — the registration slot holds ONE run per window. A second
  // workflow genie used to overwrite it while BOTH backend workflows carried
  // on running: the live run's events stopped matching, its progress was
  // cleared, and if the second dispatch was then refused its rollback wiped
  // the store out from under the first.
  it("refuses a second workflow genie instead of overwriting the live registration", async () => {
    renderHook(() => useWorkflowEventLifecycle());
    const { result } = renderHook(() => useGenieInvocation());
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.invokeGenie(workflowGenie());
      await flushUntil(() => runs.length === 1);
    });
    const firstId = useWorkflowStore.getState().preview.executionId;
    expect(firstId).not.toBeNull();

    await act(async () => {
      await result.current.invokeGenie(workflowGenie());
    });

    // Nothing else dispatched, and the running workflow keeps its id.
    expect(mockInvoke.mock.calls.filter((c) => c[0] === "run_workflow")).toHaveLength(1);
    expect(useWorkflowStore.getState().preview.executionId).toBe(firstId);
    // …and the user is told why, rather than watching the panel go blank.
    expect(vi.mocked(imeToast.error)).toHaveBeenCalled();

    await act(async () => {
      runs[0]?.resolve(firstId as string);
      await first;
    });
  });

  // Audit #374 — a rollback clears only the execution IT registered. The
  // other writer of this slot is a panel's `startWorkflowRun`, so that is the
  // realistic second registration now that a second genie is refused outright.
  it("a failing invocation does not clear an execution registered after it", async () => {
    renderHook(() => useWorkflowEventLifecycle());
    const { result } = renderHook(() => useGenieInvocation());
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.invokeGenie(workflowGenie());
      await flushUntil(() => runs.length === 1);
    });
    expect(useWorkflowStore.getState().preview.executionId).not.toBeNull();

    // A registration from the panel's own start path lands while this genie's
    // dispatch is still in flight.
    act(() => {
      useWorkflowStore.getState().setExecution("panel-execution");
    });

    await act(async () => {
      runs[0]?.reject(new Error("busy"));
      await first; // runWorkflowGenie reports the failure and resolves
    });
    expect(useWorkflowStore.getState().preview.executionId).toBe("panel-execution");
  });

  // Audit 20260928 #115 (#769 for genies): the genie path never waited for the
  // window's listeners. It now shares the panel's precondition — with no event
  // owner mounted, a genie run is refused and SHOWN rather than started with
  // nobody routing its frames.
  it("with no event owner mounted, a workflow genie dispatches nothing and says so", async () => {
    const { result } = renderHook(() => useGenieInvocation());
    await act(async () => {
      await result.current.invokeGenie(workflowGenie());
    });
    expect(mockInvoke.mock.calls.filter((c) => c[0] === "run_workflow")).toHaveLength(0);
    expect(useWorkflowStore.getState().preview.executionId).toBeNull();
    expect(vi.mocked(imeToast.error)).toHaveBeenCalled();
  });
  // A genie run is owned like a panel run: the window's active tab shows its
  // live graph, offers Cancel, and offers Restore Files once it ends.
  it("registers the active tab as the genie run's owner, with its title", async () => {
    renderHook(() => useWorkflowEventLifecycle());
    const { result } = renderHook(() => useGenieInvocation());
    let invocation!: Promise<void>;
    await act(async () => {
      invocation = result.current.invokeGenie(workflowGenie());
      await flushUntil(() => runs.length === 1);
    });
    expect(useWorkflowStore.getState().preview).toMatchObject({
      runTabId: "tab-1",
      runSource: workflowGenie().template,
      runKind: "genie",
      runTitle: "WF",
    });
    await act(async () => {
      runs[0]?.resolve(useWorkflowStore.getState().preview.executionId as string);
      await invocation;
    });
  });

  it("with no active tab, the genie run still dispatches, unowned", async () => {
    useTabStore.setState({ activeTabId: {} } as never);
    renderHook(() => useWorkflowEventLifecycle());
    const { result } = renderHook(() => useGenieInvocation());
    let invocation!: Promise<void>;
    await act(async () => {
      invocation = result.current.invokeGenie(workflowGenie());
      await flushUntil(() => runs.length === 1);
    });
    expect(useWorkflowStore.getState().preview.runTabId).toBeNull();
    await act(async () => {
      runs[0]?.resolve(useWorkflowStore.getState().preview.executionId as string);
      await invocation;
    });
  });
});
