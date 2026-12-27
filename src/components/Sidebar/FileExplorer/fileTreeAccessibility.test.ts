// @vitest-environment node
// #1882 — the file tree's drag instructions and screen-reader announcements
// must come from the active locale bundle rather than react-arborist's
// hardcoded English defaults. Node names (not internal prefixed drag ids) and
// the "end of the list" / "no longer over" fallbacks must be localized too.
import { describe, expect, it } from "vitest";
import type { Active, Over } from "@dnd-kit/core";
import enSidebar from "@/locales/en/sidebar.json";
import deSidebar from "@/locales/de/sidebar.json";
import { createFileTreeAccessibility, type Translate } from "./fileTreeAccessibility";

type Bundle = Record<string, string>;

const EN = enSidebar as unknown as Bundle;
const DE = deSidebar as unknown as Bundle;

const ARBORIST_INSTRUCTIONS =
  "To pick up a node, press the mouse button and drag it. Press Escape to cancel.";

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

/** A translator over one real locale bundle, with i18next-style interpolation. */
function translatorFor(bundle: Bundle): Translate {
  return ((key: string, opts?: Record<string, unknown>) => {
    const template = bundle[key] ?? key;
    if (!opts) return template;
    return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
      name in opts ? String(opts[name]) : match,
    );
  }) as unknown as Translate;
}

function activeNode(id: string, name: string): Active {
  return {
    id,
    data: {
      current: {
        treeId: "tree-1",
        id,
        dragIds: [id],
        node: {},
        data: { id, name, isFolder: false },
      },
    },
  } as unknown as Active;
}

function overNode(id: string, name: string): Over {
  return {
    id,
    data: { current: { treeId: "tree-1", id, data: { id, name, isFolder: false } } },
  } as unknown as Over;
}

function outerDrop(id = "__REACT_ARBORIST_OUTER_DROP__"): Over {
  return { id, data: { current: { isOuterDrop: true } } } as unknown as Over;
}

describe("createFileTreeAccessibility", () => {
  it("renders the pointer instructions from the locale bundle", () => {
    const en = createFileTreeAccessibility(translatorFor(EN));
    const de = createFileTreeAccessibility(translatorFor(DE));

    expect(EN["tree.dragInstructions"]).toBeTruthy();
    expect(en.screenReaderInstructions?.draggable).toBe(EN["tree.dragInstructions"]);
    expect(de.screenReaderInstructions?.draggable).toBe(DE["tree.dragInstructions"]);
    expect(de.screenReaderInstructions?.draggable).not.toBe(ARBORIST_INSTRUCTIONS);
  });

  it("announces drag start, over, drop and cancel with node names from the bundle", () => {
    const accessibility = createFileTreeAccessibility(translatorFor(EN));
    const announcements = accessibility.announcements!;
    const active = activeNode("/ws/notes.md", "notes");
    const over = overNode("/ws/docs", "docs");

    expect(announcements.onDragStart({ active })).toBe(
      fill(EN["tree.dragStart"], { name: "notes" }),
    );
    expect(announcements.onDragOver({ active, over })).toBe(
      fill(EN["tree.dragOver"], { name: "notes", target: "docs" }),
    );
    expect(announcements.onDragEnd({ active, over })).toBe(
      fill(EN["tree.dragEnd"], { name: "notes", target: "docs" }),
    );
    expect(announcements.onDragCancel({ active, over: null })).toBe(
      fill(EN["tree.dragCancel"], { name: "notes" }),
    );
  });

  it("uses the localized 'no longer over a row' and 'dropped alone' fallbacks", () => {
    const de = createFileTreeAccessibility(translatorFor(DE));
    const announcements = de.announcements!;
    const active = activeNode("/ws/notes.md", "notes");

    const overNone = announcements.onDragOver({ active, over: null });
    const droppedAlone = announcements.onDragEnd({ active, over: null });

    expect(overNone).toBe(fill(DE["tree.dragOverNone"], { name: "notes" }));
    expect(droppedAlone).toBe(fill(DE["tree.dragEndNone"], { name: "notes" }));
    expect(overNone).not.toContain("no longer over a row");
    expect(droppedAlone).not.toBe("Dropped notes.");
  });

  it("localizes the outer-drop 'end of the list' target", () => {
    const de = createFileTreeAccessibility(translatorFor(DE));
    const announcements = de.announcements!;
    const active = activeNode("/ws/notes.md", "notes");
    const outer = outerDrop();

    const moved = announcements.onDragOver({ active, over: outer });
    const dropped = announcements.onDragEnd({ active, over: outer });

    expect(moved).toBe(
      fill(DE["tree.dragOver"], { name: "notes", target: DE["tree.dragEndOfList"] }),
    );
    expect(dropped).toBe(
      fill(DE["tree.dragEnd"], { name: "notes", target: DE["tree.dragEndOfList"] }),
    );
    expect(moved).not.toContain("the end of the list");
    expect(DE["tree.dragEndOfList"]).not.toBe("the end of the list");
  });

  it("recognizes the namespaced outer-drop id used under a shared DndContext", () => {
    const en = createFileTreeAccessibility(translatorFor(EN));
    const announcements = en.announcements!;
    const active = activeNode("/ws/notes.md", "notes");
    const namespacedOuter = {
      id: "__react_arborist__:6:tree-1:outer",
      data: { current: {} },
    } as unknown as Over;

    expect(announcements.onDragEnd({ active, over: namespacedOuter })).toBe(
      fill(EN["tree.dragEnd"], { name: "notes", target: EN["tree.dragEndOfList"] }),
    );
  });

  it("falls back to the node id, never announcing an internal prefixed drag id", () => {
    const en = createFileTreeAccessibility(translatorFor(EN));
    const announcements = en.announcements!;
    const missingName = {
      id: "/ws/gone.md",
      data: { current: { id: "/ws/gone.md" } },
    } as unknown as Active;
    const prefixed = {
      id: "__react_arborist__:6:tree-1:node:/ws/secret.md",
      data: { current: undefined },
    } as unknown as Active;

    expect(announcements.onDragStart({ active: missingName })).toBe(
      fill(EN["tree.dragStart"], { name: "/ws/gone.md" }),
    );
    const announced = announcements.onDragStart({ active: prefixed });
    expect(announced).toBe(fill(EN["tree.dragStart"], { name: "/ws/secret.md" }));
    expect(announced).not.toContain("__react_arborist__");
  });
});
