/**
 * The right click on a row of a list: which row it is, by the names it draws itself with (and in the conversation its key, `data-row`),
 * the native menu popped through the host and what its answer does. The menu answers late, so the row is looked up again by its names
 * then (`menus.ts`). The event is not cancelled: selecting the word under the pointer is Chromium's default action of it, and Electron
 * draws no menu of its own.
 */
import type { HostApi, MenuItem } from "../../../host-interface.ts";
import type { Ask } from "../deletion/ask.ts";
import type { Hex } from "../reading/ids.ts";
import type { ReadingState } from "../reading/reading.ts";
import type { ThreadStatus } from "../state/control.tsx";
import { actsOf, menuOf, type Spot } from "./menus.ts";
import { selectedText, unitOf } from "./selection.ts";

/** What the column's menus need of the window. */
export interface Menus {
  readonly host: Pick<HostApi, "popMenu" | "writeClipboard">;
  /** The person's devices as they are when asked, whose messages the person deletes. */
  devices(): ReadonlySet<Hex>;
  /** Opens the question of a deletion. */
  onDelete(ask: Ask): void;
  /** The threads' `Status` entry; without it no menu offers one. */
  readonly status?: ThreadStatus;
}

/** What `target` is on. `of` is the key of the thread whose list it is in; the conversation's list gives none. */
function spotOf(target: Element, of: string | undefined): Spot | undefined {
  // A block of the conversation is keyed by its message, which is its thread's; a thread's row is keyed by what it draws.
  const thread = of ?? target.closest<HTMLElement>("[data-row]")?.dataset.row;
  if (thread === undefined) return undefined;
  const line = target.closest<HTMLElement>("[data-line]")?.dataset.line;
  if (line !== undefined) return { thread, is: "line", key: line };
  const answer = target.closest<HTMLElement>("[data-answer]")?.dataset.answer;
  if (answer !== undefined) return { thread, is: "answer", key: answer };
  if (of !== undefined) {
    // A thread's list names each thing that has a menu: its day words, count of replies and run lines have none.
    for (const is of ["notice", "request", "message"] as const) {
      const key = target.closest<HTMLElement>(`[data-${is}]`)?.dataset[is];
      if (key !== undefined) return { thread, is, key };
    }
    return undefined;
  }
  // A row under a typed word with a message of its own; a scheduled run's line and a run of unreadable ones draw none, and the
  // block's message answers there.
  const row = target.closest<HTMLElement>(".pd-answered-row[data-message]");
  const own = row?.querySelector(".pd-msg") ? row.dataset.message : undefined;
  return { thread, is: "message", key: own ?? thread };
}

/** Pops the native menu of the row under `target`, and acts on its answer on the row as it is held by then. */
export async function popRowMenu(
  target: Element,
  channel: Hex,
  reading: () => ReadingState,
  { host, devices, onDelete, status }: Menus,
  /** The key of the thread whose list `target` is in. */
  thread?: string,
): Promise<void> {
  // A request card's field, picker or switch: the row's menu, with its deletion, is no menu of theirs.
  if (target.matches("input, select, textarea")) return;
  const spot = spotOf(target, thread);
  if (!spot) return;
  const unit = unitOf(target);
  // The default action, the word's selection, comes once the event has been heard.
  await new Promise((resolve) => setTimeout(resolve));
  const acts = actsOf(reading(), channel, spot, devices());
  if (!acts) return;
  // The status is the thread's: any row of its block in the conversation, its opening message alone in its own list.
  const opening = thread === undefined || (spot.is === "message" && spot.key === spot.thread);
  const entry = opening ? status?.entry(channel, spot.thread) : undefined;
  const own = menuOf(acts, unit !== null && selectedText(unit) !== "");
  const between: MenuItem[] = own.length > 0 ? [{ is: "separator" }] : [];
  const items = entry ? [entry, ...between, ...own] : own;
  if (items.length === 0) return;
  const choice = await host.popMenu({ items }).catch(() => null);
  if (entry && status?.pick(channel, spot.thread, choice)) return;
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
