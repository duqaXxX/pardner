/**
 * What a harness is fed with (plan 2.6), apart from the cases that need `node:test`, so that a page of the window tests can import it:
 * the abstract changes of the contract and the harness that applies them to a sidebar source.
 */
import type { Hex } from "../../../desktop/pages/shared/reading/ids.ts";
import type { SidebarSource } from "../../../desktop/pages/shared/reading/sidebar-types.ts";

/** What a delivery can do to the sidebar, said without the events that carry it. */
export type Change =
  | { is: "add"; channel: Hex }
  | { is: "remove"; channel: Hex }
  | { is: "waiting"; channel: Hex; count: number }
  | { is: "name"; channel: Hex; name: string }
  | { is: "section"; id: string; name: string; channels: readonly Hex[]; parent?: string }
  /** The channel is deleted: it leaves the list and joins `erased`. */
  | { is: "erase"; channel: Hex }
  /** The arrangement names the Panels channel, which the list leaves out. */
  | { is: "panels"; channel: Hex }
  /** The start of the history is over (`startEnded`). */
  | { is: "startEnded" }
  /** A delivery that changes no channel, no count, no name and no section. */
  | { is: "nothing" }
  | { is: "reset" };

export interface Harness {
  readonly source: SidebarSource;
  apply(change: Change): void | Promise<void>;
}

/** The id of the `n`th channel of a test: 32 bytes, in the order of `n`. */
export const channelId = (n: number): Hex => n.toString(16).padStart(8, "0").repeat(8);

/** How many channels and sections the large case holds. */
export const LARGE = { channels: 1_000, sections: 64 } as const;

/** The changes that fill a source with `channels` channels (each named, the first of each ten waiting) and `sections` sections. */
export function fill(channels: number, sections: number): Change[] {
  const changes: Change[] = [];
  for (let n = 0; n < channels; n++) {
    changes.push(
      { is: "add", channel: channelId(n) },
      { is: "name", channel: channelId(n), name: `channel ${n}` },
    );
    if (n % 10 === 0) changes.push({ is: "waiting", channel: channelId(n), count: 1 });
  }
  for (let s = 0; s < sections; s++)
    changes.push({
      is: "section",
      id: `s${s}`,
      name: `Section ${s}`,
      channels: Array.from({ length: Math.floor(channels / sections) }, (_, i) => channelId(s + i)),
    });
  return changes;
}
