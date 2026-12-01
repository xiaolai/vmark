/**
 * Source Mode Table Context Menu
 *
 * Purpose: Shows a native-style context menu on right-click inside markdown tables
 * in Source mode, with actions for row/column insertion, deletion, and alignment.
 *
 * Key decisions:
 *   - Menu is rendered as a DOM element inside the popup host (not document.body)
 *   - Actions delegate to sourceContextDetection table action functions
 *   - Follows macOS context menu styling conventions
 *   - Placement goes through the shared `clampMenuPosition`, bounded by the
 *     editor and the window; a menu that cannot fit lands on the near margin
 *
 * @coordinates-with sourceContextDetection/tableDetection.ts — table structure detection
 * @coordinates-with sourceContextDetection/tableActions.ts — table manipulation functions
 * @coordinates-with shared/sourcePopupUtils.ts — popup host and coordinate system
 * @coordinates-with utils/menuPosition.ts — the shared clamp
 * @module plugins/codemirror/sourceTableContextMenu
 */

import { EditorView, ViewPlugin } from "@codemirror/view";
import { hostNotify } from "@/plugins/shared/hostNotify";
import i18n from "@/i18n";
import { icons } from "@/utils/icons";
import { getPopupHost, toHostCoords } from "@/plugins/shared/sourcePopupUtils";
import { clampMenuPosition, menuBoundsWithin, viewportMenuBounds } from "@/utils/menuPosition";
import { getSourceTableInfo } from "@/plugins/sourceContextDetection/tableDetection";
import type { SourceTableInfo, TableAlignment } from "@/plugins/sourceContextDetection/tableTypes";
import {
  insertRowAbove,
  insertRowBelow,
  insertColumnLeft,
  insertColumnRight,
  deleteRow,
  deleteColumn,
  deleteTable,
  setColumnAlignment,
  setAllColumnsAlignment,
  formatTable,
} from "@/plugins/sourceContextDetection/tableActions";

interface MenuAction {
  label: string;
  icon: string;
  action: (view: EditorView, info: SourceTableInfo) => void;
  dividerAfter?: boolean;
  danger?: boolean;
  disabled?: boolean;
}

/**
 * Source Table Context Menu View
 */
class SourceTableContextMenuView {
  private container: HTMLElement;
  private isVisible = false;
  private host: HTMLElement;

  constructor(private view: EditorView) {
    this.container = this.buildContainer();
    this.host = getPopupHost(view) ?? view.dom;
    this.container.style.position = "absolute";
    this.host.appendChild(this.container);
    document.addEventListener("mousedown", this.handleClickOutside);
    document.addEventListener("keydown", this.handleKeydown);
  }

  private buildContainer(): HTMLElement {
    const container = document.createElement("div");
    container.className = "vm-menu table-context-menu";
    container.style.display = "none";
    return container;
  }

  private buildMenu(info: SourceTableInfo): void {
    this.container.innerHTML = "";

    const onSeparator = info.rowIndex === 1;

    const alignCol =
      (alignment: TableAlignment) => (view: EditorView, info: SourceTableInfo) =>
        setColumnAlignment(view, info, alignment);

    const alignAll =
      (alignment: TableAlignment) => (view: EditorView, info: SourceTableInfo) =>
        setAllColumnsAlignment(view, info, alignment);

    const actions: MenuAction[] = [
      {
        label: i18n.t("editor:sourceTable.menu.insertRowAbove"),
        icon: icons.rowAbove,
        action: (v, i) => insertRowAbove(v, i),
      },
      {
        label: i18n.t("editor:sourceTable.menu.insertRowBelow"),
        icon: icons.rowBelow,
        action: (v, i) => insertRowBelow(v, i),
      },
      {
        label: i18n.t("editor:sourceTable.menu.insertColumnLeft"),
        icon: icons.colLeft,
        action: (v, i) => insertColumnLeft(v, i),
      },
      {
        label: i18n.t("editor:sourceTable.menu.insertColumnRight"),
        icon: icons.colRight,
        action: (v, i) => insertColumnRight(v, i),
        dividerAfter: true,
      },
      {
        label: i18n.t("editor:sourceTable.menu.deleteRow"),
        icon: icons.deleteRow,
        action: (v, i) => deleteRow(v, i),
        danger: true,
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.deleteColumn"),
        icon: icons.deleteCol,
        action: (v, i) => deleteColumn(v, i),
        danger: true,
      },
      {
        label: i18n.t("editor:sourceTable.menu.deleteTable"),
        icon: icons.deleteTable,
        action: (v, i) => deleteTable(v, i),
        danger: true,
        dividerAfter: true,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignColumnLeft"),
        icon: icons.alignLeft,
        action: alignCol("left"),
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignColumnCenter"),
        icon: icons.alignCenter,
        action: alignCol("center"),
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignColumnRight"),
        icon: icons.alignRight,
        action: alignCol("right"),
        dividerAfter: true,
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignAllLeft"),
        icon: icons.alignAllLeft,
        action: alignAll("left"),
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignAllCenter"),
        icon: icons.alignAllCenter,
        action: alignAll("center"),
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.alignAllRight"),
        icon: icons.alignAllRight,
        action: alignAll("right"),
        dividerAfter: true,
        disabled: onSeparator,
      },
      {
        label: i18n.t("editor:sourceTable.menu.formatTable"),
        icon: icons.formatTable,
        action: (v, i) => {
          if (formatTable(v, i)) {
            hostNotify.success(i18n.t("dialog:toast.tableFormatted"));
          } else {
            hostNotify.info(i18n.t("dialog:toast.tableAlreadyFormatted"));
          }
        },
      },
    ];

    for (const item of actions) {
      const menuItem = document.createElement("button");
      let className = "table-context-menu-item";
      if (item.danger) className += " table-context-menu-item-danger";
      if (item.disabled) className += " table-context-menu-item-disabled";
      menuItem.className = className;
      menuItem.type = "button";
      if (item.disabled) menuItem.disabled = true;

      const iconSpan = document.createElement("span");
      iconSpan.className = "table-context-menu-icon";
      iconSpan.innerHTML = item.icon;
      menuItem.appendChild(iconSpan);

      const labelSpan = document.createElement("span");
      labelSpan.className = "table-context-menu-label";
      labelSpan.textContent = item.label;
      menuItem.appendChild(labelSpan);

      menuItem.addEventListener("mousedown", (e) => e.preventDefault());
      if (!item.disabled) {
        menuItem.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          item.action(this.view, info);
          this.hide();
        });
      }

      this.container.appendChild(menuItem);

      if (item.dividerAfter) {
        const divider = document.createElement("div");
        divider.className = "table-context-menu-divider";
        this.container.appendChild(divider);
      }
    }
  }

  show(x: number, y: number, info: SourceTableInfo): void {
    this.buildMenu(info);

    this.container.style.display = "flex";
    const hostPos = toHostCoords(this.host, { top: y, left: x });
    this.container.style.left = `${hostPos.left}px`;
    this.container.style.top = `${hostPos.top}px`;

    requestAnimationFrame(() => {
      // Measured in viewport coordinates; bounded by the editor and the window.
      const screen = viewportMenuBounds({ width: window.innerWidth, height: window.innerHeight });
      const bounds = menuBoundsWithin(screen, this.host.getBoundingClientRect());
      const clamped = clampMenuPosition({ x, y }, this.container.getBoundingClientRect(), bounds);
      if (clamped.x === x && clamped.y === y) return;
      const pos = toHostCoords(this.host, { top: clamped.y, left: clamped.x });
      this.container.style.left = `${pos.left}px`;
      this.container.style.top = `${pos.top}px`;
    });

    this.isVisible = true;
  }

  hide(): void {
    this.container.style.display = "none";
    this.isVisible = false;
  }

  private handleClickOutside = (e: MouseEvent): void => {
    if (!this.isVisible) return;
    const target = e.target as Node;
    if (!this.container.contains(target)) {
      this.hide();
    }
  };

  private handleKeydown = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && this.isVisible) {
      this.hide();
      this.view.focus();
    }
  };

  destroy(): void {
    document.removeEventListener("mousedown", this.handleClickOutside);
    document.removeEventListener("keydown", this.handleKeydown);
    this.container.remove();
  }
}

/**
 * ViewPlugin that owns the table context menu lifecycle.
 * Using ViewPlugin.fromClass ensures destroy() is called when the
 * editor view is recreated (e.g., mode switching), preventing
 * leaked document-level event listeners (#283).
 */
const tableContextMenuPlugin = ViewPlugin.fromClass(
  class {
    contextMenu: SourceTableContextMenuView | null = null;

    constructor(_view: EditorView) {}

    destroy() {
      this.contextMenu?.destroy();
      this.contextMenu = null;
    }
  },
  {
    eventHandlers: {
      contextmenu(event: MouseEvent, view: EditorView) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        /* v8 ignore next -- @preserve null pos guard: contextmenu always fires inside editor in tests */
        if (pos === null) return false;

        // Move cursor to click position
        view.dispatch({
          selection: { anchor: pos },
        });

        // Check if inside table
        const tableInfo = getSourceTableInfo(view);
        if (!tableInfo) return false;

        event.preventDefault();

        // Create context menu if not exists
        if (!this.contextMenu) {
          this.contextMenu = new SourceTableContextMenuView(view);
        }

        this.contextMenu.show(event.clientX, event.clientY, tableInfo);
        return true;
      },
    },
  }
);

/**
 * All extensions for source table context menu.
 */
export const sourceTableContextMenuExtensions = [tableContextMenuPlugin];
