/** What the relay refused for good and no message of the app's says in its own row (messages design 10). */
import { rowOf } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import type { ChannelsState, Device, OutboxItem } from "../../host-interface.ts";
import { type Hex, refKey } from "./reading/ids.ts";
import { deletionRefused, notSaved } from "./sentences.ts";

type Undelivered = ChannelsState["undelivered"];

/** A refused item a screen says once: the channel and the name it is acknowledged by, and its words. */
export interface Refused {
  readonly channel: string;
  readonly name: string;
  readonly sentence: string;
}

// A refused deletion lists what it named, which is nothing for a channel's.
const wordsOf = (
  item: OutboxItem,
  rows: readonly (RowName | "channel-deletion")[],
  device?: Device,
): string | undefined => {
  if (item.targets)
    return item.targets.length === 0 && rows.includes("channel-deletion")
      ? deletionRefused(item.code, device)
      : undefined;
  const row = rowOf(item);
  return row !== undefined && rows.includes(row) ? notSaved(item.code, device) : undefined;
};

/** The refused items of the kinds `rows`, which the screen writes: a name or a setting as not saved, a channel's deletion as not deleted. */
export const refusedItems = (
  undelivered: Undelivered | undefined,
  rows: readonly (RowName | "channel-deletion")[],
  device?: Device,
): Refused[] =>
  Object.entries(undelivered ?? {}).flatMap(([channel, items]) =>
    items.flatMap((item) => {
      const sentence = wordsOf(item, rows, device);
      return sentence === undefined ? [] : [{ channel, name: item.name, sentence }];
    }),
  );

/**
 * The messages that refused deletions named, by their key, each with the words under it: `last`, where it says the same, so that a
 * context that holds it redraws no row for an event that changed none.
 */
export function notDeleted(
  undelivered: Undelivered | undefined,
  device?: Device,
  last?: ReadonlyMap<Hex, string>,
): ReadonlyMap<Hex, string> {
  const next = new Map(
    Object.values(undelivered ?? {})
      .flat()
      .flatMap((item) =>
        (item.targets ?? []).map(
          (target) => [refKey(target), deletionRefused(item.code, device)] as const,
        ),
      ),
  );
  const same =
    last?.size === next.size && [...next].every(([key, words]) => last.get(key) === words);
  return same ? last : next;
}
