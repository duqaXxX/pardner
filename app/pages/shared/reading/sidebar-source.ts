/**
 * The sidebar's source over the store (plan 2.6): the channels with the count of threads waiting in each, the names and the arrangement, and
 * nothing of a message. A part keeps its object while it does not change, so that a memoised row of a channel renders only when its count does.
 */
import { waiting } from "./derived.ts";
import { personIcon, personName } from "./reading.ts";
import type { SidebarChannel, SidebarSnapshot, SidebarSource } from "./sidebar-types.ts";
import { isComing, type ReadingSnapshot, type ReadingStore } from "./store.ts";

/** The held channels but the Panels one, by id (the model's map holds them in the order it met them), each entry and the list kept from `old` where nothing differs. */
function channelsOf(
  { reading, history }: ReadingSnapshot,
  old: readonly SidebarChannel[],
): readonly SidebarChannel[] {
  const held = new Map(old.map((entry) => [entry.id, entry]));
  const next = [...reading.channels.values()]
    .filter((channel) => channel.id !== reading.arrangement.panels)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((channel) => {
      const count = waiting(channel);
      const coming = isComing(history, channel.id);
      const entry = held.get(channel.id);
      return entry?.waiting === count && (entry.coming === true) === coming
        ? entry
        : { id: channel.id, waiting: count, ...(coming && { coming }) };
    });
  const same = next.length === old.length && next.every((entry, i) => entry === old[i]);
  return same ? old : next;
}

/** The sidebar's snapshot of the store's: `old` when it holds the same. */
function sidebarOf(snapshot: ReadingSnapshot, old: SidebarSnapshot | undefined): SidebarSnapshot {
  const { reading, history } = snapshot;
  const name = personName(reading.names);
  const icon = personIcon(reading.names);
  const next: SidebarSnapshot = {
    channels: channelsOf(snapshot, old?.channels ?? []),
    erased: reading.erased,
    startEnded: history.startEnded,
    names: reading.names,
    arrangement: reading.arrangement,
    ...(name !== undefined && { personName: name }),
    ...(icon !== undefined && { personIcon: icon }),
    generation: reading.generation,
  };
  const same =
    old !== undefined &&
    (Object.keys({ ...old, ...next }) as (keyof SidebarSnapshot)[]).every(
      (k) => next[k] === old[k],
    );
  return same ? old : next;
}

/** The source the sidebar reads, over `store`: make one per store, beside it, since each follows the store until `stop()`. */
export function sidebarSource(store: ReadingStore): SidebarSource {
  let from: ReadingSnapshot | undefined;
  let held: SidebarSnapshot | undefined;
  const get = (): SidebarSnapshot => {
    const snapshot = store.snapshot();
    if (held === undefined || snapshot !== from) {
      held = sidebarOf(snapshot, held);
      from = snapshot;
    }
    return held;
  };
  // Follows the store whether or not it is asked, so that what the store drops at a reset or at `stop()` is not held here either (plan 3).
  store.subscribe(get);
  return { get, subscribe: (listener) => store.subscribe(listener) };
}
