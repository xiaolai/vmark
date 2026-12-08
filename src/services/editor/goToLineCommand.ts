/**
 * Go to Line command — palette and shortcut entry. Registered from
 * `registerViewCommands` so the keybinding's command id is on the bus.
 *
 * @coordinates-with services/editor/goToLineSession.ts — opens the popup
 * @coordinates-with services/commands/viewCommands.ts — owner-batch registration
 * @module services/editor/goToLineCommand
 */

import i18n from "@/i18n";
import { registerCommands, type CommandDefinition } from "@/services/commands/CommandBus";
import { openGoToLine } from "./goToLineSession";

const OWNER = "go-to-line-command";

function windowLabelFrom(ctx: { windowLabel?: unknown }): string {
  return typeof ctx.windowLabel === "string" && ctx.windowLabel ? ctx.windowLabel : "main";
}

/** Register `editor.goToLine` as its own owner batch. */
export function registerGoToLineCommand(): void {
  const spec: CommandDefinition = {
    id: "editor.goToLine",
    title: () => i18n.t("commands:editor.goToLine"),
    // The shortcut row owns the sentence. A service cannot read `settings`:
    // that bundle is not in the boot list, so the key would render raw.
    category: "view",
    run: (_args, ctx) => {
      openGoToLine(windowLabelFrom(ctx));
    },
  };
  registerCommands(OWNER, [spec]);
}
