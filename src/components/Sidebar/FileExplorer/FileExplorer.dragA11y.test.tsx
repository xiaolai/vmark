// #1882 — the rendered file tree must wire its react-arborist accessibility
// prop to the sidebar locale bundle: the hidden instructions referenced by each
// draggable row's aria-describedby, and the live region announcements, must be
// localized and follow a language change instead of arborist's English defaults.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceInstancesStore } from "@/stores/workspaceInstancesStore";
import type { FileNode } from "./types";

const i18nState = vi.hoisted(() => ({ locale: "en" as string }));

type Bundle = Record<string, string>;

vi.mock("react-i18next", async () => {
  const en = (await import("@/locales/en/sidebar.json")).default as unknown as Bundle;
  const de = (await import("@/locales/de/sidebar.json")).default as unknown as Bundle;
  const bundles: Record<string, Bundle> = { en, de };
  return {
    useTranslation: () => {
      const locale = i18nState.locale;
      const bundle = bundles[locale] ?? bundles.en;
      const t = (key: string, opts?: Record<string, unknown>) => {
        const template = bundle[key] ?? bundles.en[key] ?? key;
        if (!opts) return template;
        return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
          name in opts ? String(opts[name]) : match,
        );
      };
      return { t, i18n: { language: locale } };
    },
  };
});

vi.mock("@/contexts/WindowContext", () => ({
  useWindowLabel: () => "main",
}));

const treeState: { tree: FileNode[]; isLoading: boolean } = { tree: [], isLoading: false };

vi.mock("./useFileTree", () => ({
  useFileTree: () => ({
    tree: treeState.tree,
    isLoading: treeState.isLoading,
    error: null,
    refresh: vi.fn(),
  }),
}));

import enSidebar from "@/locales/en/sidebar.json";
import deSidebar from "@/locales/de/sidebar.json";
import { FileExplorer } from "./FileExplorer";

const EN = enSidebar as unknown as Bundle;
const DE = deSidebar as unknown as Bundle;

const ARBORIST_INSTRUCTIONS =
  "To pick up a node, press the mouse button and drag it. Press Escape to cancel.";

const LOADED: FileNode[] = [
  { id: "/ws/docs", name: "docs", isFolder: false },
  { id: "/ws/notes.md", name: "notes", isFolder: false },
];

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest('[role="treeitem"]') as HTMLElement;
}

function instructionsFor(name: string): string {
  const id = rowOf(name).getAttribute("aria-describedby");
  expect(id).toBeTruthy();
  return document.getElementById(id as string)?.textContent ?? "";
}

function liveRegion(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[id^="DndLiveRegion-"]');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

beforeEach(() => {
  i18nState.locale = "en";
  treeState.tree = LOADED;
  treeState.isLoading = false;
  useWorkspaceStore.setState({ isWorkspaceMode: true, rootPath: "/ws" });
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState((s) => ({ general: { ...s.general, workspaceRailMode: false } }));
  useWorkspaceInstancesStore.getState().resetWorkspaceInstances();
});

describe("FileExplorer — localized react-arborist accessibility", () => {
  it("renders the hidden instructions from the locale bundle and updates on locale change", () => {
    const { rerender } = render(<FileExplorer currentFilePath={null} />);

    expect(EN["tree.dragInstructions"]).toBeTruthy();
    expect(instructionsFor("notes")).toBe(EN["tree.dragInstructions"]);

    i18nState.locale = "de";
    rerender(<FileExplorer currentFilePath={null} />);

    expect(instructionsFor("notes")).toBe(DE["tree.dragInstructions"]);
    expect(instructionsFor("notes")).not.toBe(EN["tree.dragInstructions"]);
    expect(instructionsFor("notes")).not.toBe(ARBORIST_INSTRUCTIONS);
  });

  it("announces drag start in the live region using the active locale", async () => {
    i18nState.locale = "de";
    render(<FileExplorer currentFilePath={null} />);

    const notes = screen.getByText("notes");
    fireEvent.mouseDown(notes, { clientX: 10, clientY: 30, button: 0 });
    await act(async () => {
      fireEvent.mouseMove(document, { clientX: 10, clientY: 5 });
    });

    const announced = liveRegion().textContent ?? "";
    const localized = [
      fill(DE["tree.dragStart"], { name: "notes" }),
      fill(DE["tree.dragOverNone"], { name: "notes" }),
      fill(DE["tree.dragOver"], { name: "notes", target: DE["tree.dragEndOfList"] }),
      fill(DE["tree.dragEnd"], { name: "notes", target: DE["tree.dragEndOfList"] }),
      fill(DE["tree.dragEndNone"], { name: "notes" }),
    ];
    expect(localized).toContain(announced);
    expect(announced).not.toBe("Picked up notes.");
    expect(announced).not.toContain("Draggable item");

    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 10, clientY: 5 });
    });
  });
});
