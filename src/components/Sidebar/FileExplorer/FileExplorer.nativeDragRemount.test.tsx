// #1714 — dropping a file onto the window crashed the whole view with
// "Cannot have two HTML5 backends at the same time."
//
// react-arborist 4 wrapped its Tree in react-dnd's DndProvider. That provider's
// window-global manager was discarded when its last provider unmounted, even
// while the manager's HTML5 backend was still set up. A pending NATIVE-item
// drag (file, link, text) kept it set up: the backend registers a synthetic
// source for it that only the DOM `drop` or final `dragleave` removes, and
// Tauri's drag-drop handler can intercept both. The remounted Tree then built a
// SECOND backend: react-dnd threw during commit.
//
// react-arborist 5 replaced react-dnd with @dnd-kit. Each Tree mount owns a
// React-context DndContext — no window-global backend to collide with — and
// native OS file drags never reach its pointer/touch sensors. These cases stay
// as the regression net: a native file drag followed by any Tree remount must
// not throw, must leave the remounted tree showing its rows, and must leave
// exactly one DndContext's accessibility wiring in the document (the old
// mount's hidden instructions and live region torn down). A pointer drag in
// progress at remount is also checked: the fresh tree must not inherit the
// old tree's drag state, and it must still accept a new drag.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  useWorkspaceInstancesStore,
  type WindowWorkspaceState,
  type WorkspaceInstanceRecord,
} from "@/stores/workspaceInstancesStore";
import type { FileNode } from "./types";

vi.mock("@/contexts/WindowContext", () => ({
  useWindowLabel: () => "main",
}));

interface TreeState {
  tree: FileNode[];
  isLoading: boolean;
}

const treeState: TreeState = { tree: [], isLoading: false };

vi.mock("./useFileTree", () => ({
  useFileTree: () => ({
    tree: treeState.tree,
    isLoading: treeState.isLoading,
    error: null,
    refresh: vi.fn(),
  }),
}));

import { FileExplorer } from "./FileExplorer";

const LOADED: FileNode[] = [
  { id: "/ws/需求文档.md", name: "需求文档", isFolder: false },
  { id: "/ws/notes.md", name: "notes", isFolder: false },
];

function setTree(next: TreeState): void {
  treeState.tree = next.tree;
  treeState.isLoading = next.isLoading;
}

/** An OS file drag entering the webview — the half of the gesture it does see. */
function nativeFileDragEnter(): void {
  const event = new Event("dragenter", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: ["Files"], files: [], items: [], getData: () => "", setData: () => {} },
  });
  document.body.dispatchEvent(event);
}

const LIVE_REGION_SELECTOR = '[id^="DndLiveRegion-"]';

function liveRegionIds(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>(LIVE_REGION_SELECTOR)).map((el) => el.id);
}

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest('[role="treeitem"]') as HTMLElement;
}

function describedByOf(row: HTMLElement): string {
  const id = row.getAttribute("aria-describedby");
  expect(id).toBeTruthy();
  return id as string;
}

/**
 * The mount is whole: one tree, its rows, each row wired to the hidden
 * instructions of THIS mount's dnd-kit context, and exactly one live region.
 */
function expectWorkingTree(names: string[]): void {
  expect(screen.getByRole("tree")).toBeTruthy();
  expect(screen.getAllByRole("treeitem")).toHaveLength(names.length);
  for (const name of names) {
    const instructions = document.getElementById(describedByOf(rowOf(name)));
    expect(instructions, `${name} must point at its dnd-kit instructions`).not.toBeNull();
    expect(instructions?.textContent?.trim()).toBeTruthy();
  }
  expect(liveRegionIds()).toHaveLength(1);
}

function activateRailInstance(id: string): void {
  useWorkspaceInstancesStore.setState({
    instances: { [id]: { workspaceInstanceId: id } as WorkspaceInstanceRecord },
    windows: { main: { activeWorkspaceInstanceId: id } as WindowWorkspaceState },
  });
}

describe("FileExplorer — native file drop followed by a tree remount (#1714)", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ isWorkspaceMode: true, rootPath: "/ws" });
    setTree({ tree: LOADED, isLoading: false });
  });

  afterEach(() => {
    cleanup();
    useSettingsStore.setState((s) => ({ general: { ...s.general, workspaceRailMode: false } }));
    useWorkspaceInstancesStore.getState().resetWorkspaceInstances();
    // Unmounting the explorer tears its dnd-kit context down, drag or not.
    expect(screen.queryByRole("tree")).toBeNull();
    expect(liveRegionIds()).toEqual([]);
  });

  it("survives the tree reloading while the file drag is still open", () => {
    const { rerender } = render(<FileExplorer currentFilePath={null} />);
    expectWorkingTree(["需求文档", "notes"]);
    const oldLive = liveRegionIds()[0];
    const oldDescribedBy = describedByOf(rowOf("notes"));

    act(() => nativeFileDragEnter());

    // The drop opens the dropped file's workspace: the listing empties while
    // the new root loads (Tree unmounts), then comes back (Tree remounts).
    useWorkspaceStore.setState({ rootPath: "/other" });
    setTree({ tree: [], isLoading: true });
    rerender(<FileExplorer currentFilePath={null} />);
    expect(screen.queryByRole("tree")).toBeNull();
    expect(liveRegionIds()).toEqual([]);
    expect(document.getElementById(oldDescribedBy)).toBeNull();

    setTree({ tree: LOADED, isLoading: false });
    expect(() => rerender(<FileExplorer currentFilePath={null} />)).not.toThrow();
    expectWorkingTree(["需求文档", "notes"]);
    // The remount owns a fresh dnd-kit context; the old one is gone.
    const newLive = liveRegionIds()[0];
    expect(newLive).not.toBe(oldLive);
    expect(document.getElementById(oldLive)).toBeNull();
    expect(describedByOf(rowOf("notes"))).not.toBe(oldDescribedBy);
  });

  it("survives the whole explorer unmounting and remounting (sidebar toggle, view switch)", () => {
    const first = render(<FileExplorer currentFilePath={null} />);
    expectWorkingTree(["需求文档", "notes"]);
    const oldLive = liveRegionIds()[0];
    act(() => nativeFileDragEnter());
    first.unmount();
    expect(liveRegionIds()).toEqual([]);

    expect(() => render(<FileExplorer currentFilePath={null} />)).not.toThrow();
    expectWorkingTree(["需求文档", "notes"]);
    expect(liveRegionIds()[0]).not.toBe(oldLive);
    expect(document.getElementById(oldLive)).toBeNull();
  });

  it("survives rail workspace switches remounting the mounted Tree under a new key", () => {
    useSettingsStore.setState((s) => ({ general: { ...s.general, workspaceRailMode: true } }));
    activateRailInstance("ws-a");
    const { rerender } = render(<FileExplorer currentFilePath={null} />);
    expectWorkingTree(["需求文档", "notes"]);
    act(() => nativeFileDragEnter());

    let previousTree = screen.getByRole("tree");
    let previousLive = liveRegionIds()[0];
    for (const id of ["ws-b", "ws-c"]) {
      act(() => activateRailInstance(id));
      expect(() => rerender(<FileExplorer currentFilePath={null} />)).not.toThrow();
      expectWorkingTree(["需求文档", "notes"]);
      const tree = screen.getByRole("tree");
      expect(tree).not.toBe(previousTree);
      const live = liveRegionIds()[0];
      expect(live).not.toBe(previousLive);
      expect(document.getElementById(previousLive)).toBeNull();
      previousTree = tree;
      previousLive = live;
    }
  });

  it("survives repeated drops, each followed by a reload", () => {
    const { rerender } = render(<FileExplorer currentFilePath={null} />);
    for (let i = 0; i < 3; i++) {
      act(() => nativeFileDragEnter());

      setTree({ tree: [], isLoading: true });
      rerender(<FileExplorer currentFilePath={null} />);
      expect(screen.queryByRole("tree")).toBeNull();
      setTree({ tree: LOADED, isLoading: false });
      expect(() => rerender(<FileExplorer currentFilePath={null} />)).not.toThrow();
      expectWorkingTree(["需求文档", "notes"]);
    }
  });

  it("does not carry an open pointer drag into the remounted tree", async () => {
    const first = render(<FileExplorer currentFilePath={null} />);
    expectWorkingTree(["需求文档", "notes"]);
    const node = screen.getByText("notes");
    fireEvent.mouseDown(node, { clientX: 10, clientY: 30, button: 0 });
    await act(async () => {
      fireEvent.mouseMove(document, { clientX: 10, clientY: 5 });
    });
    // A drag is active: the row plus arborist's drag preview both show "notes".
    expect(screen.getAllByText("notes")).toHaveLength(2);

    first.unmount();
    expect(liveRegionIds()).toEqual([]);

    expect(() => render(<FileExplorer currentFilePath={null} />)).not.toThrow();
    expectWorkingTree(["需求文档", "notes"]);
    // No preview survived the unmount: one copy per row.
    expect(screen.getAllByText("notes")).toHaveLength(1);

    // The stale gesture's release is ignored, and the new tree still drags.
    expect(() => fireEvent.mouseUp(document, { clientX: 10, clientY: 5 })).not.toThrow();
    expectWorkingTree(["需求文档", "notes"]);

    fireEvent.mouseDown(screen.getByText("notes"), { clientX: 10, clientY: 30, button: 0 });
    await act(async () => {
      fireEvent.mouseMove(document, { clientX: 10, clientY: 5 });
    });
    expect(screen.getAllByText("notes")).toHaveLength(2);
    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 10, clientY: 5 });
    });
    expectWorkingTree(["需求文档", "notes"]);
  });
});
