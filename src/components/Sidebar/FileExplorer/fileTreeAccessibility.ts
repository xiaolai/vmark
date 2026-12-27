/**
 * fileTreeAccessibility — localized screen-reader instructions and drag
 * announcements for the file explorer's react-arborist tree.
 *
 * Purpose: react-arborist 5 feeds @dnd-kit's DndContext with pointer-only
 * instructions and announcements built from node names, but its defaults are
 * hardcoded English. This builds the same accessibility object from the
 * sidebar locale bundle so assistive technology hears the active language.
 *
 * Key decisions:
 *   - Mirrors arborist's default announcement wording and fallbacks: the
 *     active node's `data.name`, then its id, then the de-prefixed dnd id; the
 *     outer drop target reads as the localized "end of the list".
 *   - Only the four announcements @dnd-kit calls unconditionally are
 *     provided; onDragMove stays undefined like arborist's default, so
 *     pointer movement does not flood the live region.
 *   - Pure: the translator is a parameter, so it is unit-tested without React.
 *
 * @coordinates-with FileExplorer.tsx — memoizes this object per translator and passes it to <Tree accessibility>
 * @module components/Sidebar/FileExplorer/fileTreeAccessibility
 */
import type { Active, Announcements, DndContextProps, Over } from "@dnd-kit/core";
import type { TFunction } from "i18next";

/** The real `t` this helper receives, typed against the sidebar namespace. */
export type Translate = TFunction<"sidebar">;

type DragItem = Pick<Active, "id" | "data">;
type TreeAccessibility = NonNullable<DndContextProps["accessibility"]>;

const DND_PREFIX = "__react_arborist__:";
const NODE_MARKER = ":node:";
const OUTER_SUFFIX = ":outer";
const OUTER_DROP_ID = "__REACT_ARBORIST_OUTER_DROP__";

/** The part after a namespaced `<prefix><length>:<treeId>` drag id, if any. */
function namespacedRest(key: string): string | null {
  if (!key.startsWith(DND_PREFIX)) return null;
  const lengthEnd = key.indexOf(":", DND_PREFIX.length);
  if (lengthEnd === -1) return null;
  const lengthText = key.slice(DND_PREFIX.length, lengthEnd);
  if (!/^\d+$/.test(lengthText)) return null;
  const treeIdEnd = lengthEnd + 1 + Number(lengthText);
  if (treeIdEnd > key.length) return null;
  return key.slice(treeIdEnd);
}

function parseNodeDndId(key: string): string | null {
  const rest = namespacedRest(key);
  return rest !== null && rest.startsWith(NODE_MARKER) ? rest.slice(NODE_MARKER.length) : null;
}

function isOuterDropId(key: string): boolean {
  return key === OUTER_DROP_ID || namespacedRest(key) === OUTER_SUFFIX;
}

/** Node label for an active/over item: display name, then id, never a prefixed drag id. */
function itemLabel(item: DragItem | Over, t: Translate): string {
  const key = String(item.id);
  const current = item.data.current as Record<string, unknown> | undefined;
  if (current?.isOuterDrop === true || isOuterDropId(key)) {
    return t("tree.dragEndOfList");
  }
  const payload = current?.data;
  if (payload && typeof payload === "object" && "name" in payload) {
    const name = (payload as { name?: unknown }).name;
    if (typeof name === "string" || typeof name === "number") return String(name);
  }
  if (typeof current?.id === "string" || typeof current?.id === "number") {
    return String(current.id);
  }
  return parseNodeDndId(key) ?? key;
}

/** Localized @dnd-kit accessibility object for the file explorer `<Tree>`. */
export function createFileTreeAccessibility(t: Translate): TreeAccessibility {
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("tree.dragStart", { name: itemLabel(active, t) }),
    onDragOver: ({ active, over }) =>
      over
        ? t("tree.dragOver", {
            name: itemLabel(active, t),
            target: itemLabel(over, t),
          })
        : t("tree.dragOverNone", { name: itemLabel(active, t) }),
    onDragEnd: ({ active, over }) =>
      over
        ? t("tree.dragEnd", {
            name: itemLabel(active, t),
            target: itemLabel(over, t),
          })
        : t("tree.dragEndNone", { name: itemLabel(active, t) }),
    onDragCancel: ({ active }) => t("tree.dragCancel", { name: itemLabel(active, t) }),
  };

  return {
    screenReaderInstructions: { draggable: t("tree.dragInstructions") },
    announcements,
  };
}
