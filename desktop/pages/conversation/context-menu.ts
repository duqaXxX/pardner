/**
 * The right click on a row of the column: which row it is, by the names the rows draw themselves with, the native menu popped through the
 * host and what its answer does. The menu answers late, so the row is looked up again by its names then (`menus.ts`). The event is not
 * cancelled: selecting the word under the pointer is Chromium's default action of it, and Electron draws no menu of its own.
 */
import type { HostApi } from "../../host-interface.ts";
import type { Ask } from "../shared/deletion/ask.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { actsOf, menuOf, type Spot } from "./menus.ts";
import { selectedText, unitOf } from "./selection.ts";

/** What the column's menus need of the window. */
export interface Menus {
  readonly host: Pick<HostApi, "popMenu" | "writeClipboard">;
  /** The person's devices as they are when asked, whose messages the person deletes. */
  devices(): ReadonlySet<Hex>;
  /** Opens the question of a deletion. */
  onDelete(ask: Ask): void;
}

function spotOf(target: Element): Spot | undefined {
  const block = target.closest<HTMLElement>(".pd-block")?.dataset.message;
  if (block === undefined) return undefined;
  const line = target.closest<HTMLElement>("[data-line]")?.dataset.line;
  if (line !== undefined) return { block, is: "line", key: line };
  const answer = target.closest<HTMLElement>("[data-answer]")?.dataset.answer;
  if (answer !== undefined) return { block, is: "answer", key: answer };
  // A row under a typed word with a message of its own; a scheduled run's line and a run of unreadable ones draw none, and the
  // block's message answers there.
  const row = target.closest<HTMLElement>(".pd-answered-row[data-message]");
  const own = row?.querySelector(".pd-msg") ? row.dataset.message : undefined;
  return { block, is: "message", key: own ?? block };
}

/** Pops the native menu of the row under `target`, and acts on its answer on the row as it is held by then. */
export async function popRowMenu(
  target: Element,
  channel: Hex,
  reading: () => ReadingState,
  { host, devices, onDelete }: Menus,
): Promise<void> {
  const spot = spotOf(target);
  if (!spot) return;
  const unit = unitOf(target);
  // The default action, the word's selection, comes once the event has been heard.
  await new Promise((resolve) => setTimeout(resolve));
  const acts = actsOf(reading(), channel, spot, devices());
  const items = acts ? menuOf(acts, unit !== null && selectedText(unit) !== "") : [];
  if (items.length === 0) return;
  const choice = await host.popMenu({ items }).catch(() => null);
  const now = choice === null ? undefined : actsOf(reading(), channel, spot, devices());
  if (!now) return;
  if (choice === "delete") {
    if (now.offer) onDelete(now.offer.ask);
    return;
  }
  const text = choice === "selection" ? unit && selectedText(unit) : now.copy?.text;
  // A text longer than the clipboard's request takes is refused, and nothing is copied.
  if (text) await host.writeClipboard({ text }).catch(() => {});
}
