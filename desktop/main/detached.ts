/**
 * The threads that have their own window (#115), as far as the link is concerned: the app holds one copy of the messages, so a drop of
 * the older history must spare what a detached window shows, which the page that asks for the drop does not know of.
 */
import { type DetachedThread, MAX_KEPT } from "../../app/host-interface.ts";
import type { LinkInterface } from "../../app/main/router.ts";
import { refKey, refOfKey } from "../../app/pages/shared/reading/ids.ts";

/** The link's `history:drop`, which keeps the threads of `detached` as well; it is asked at each drop, so the set may change. */
export function keepingDetached(
  link: Pick<LinkInterface, "drop">,
  detached: () => readonly DetachedThread[],
): Pick<LinkInterface, "drop"> {
  return {
    drop(from, argument) {
      const held = new Set(argument.keep.map(refKey));
      const more = detached().flatMap(({ channel, thread }) =>
        channel === argument.channel && !held.has(thread) ? (refOfKey(thread) ?? []) : [],
      );
      const keep = [...argument.keep, ...more];
      // Past the contract's bound the link's process ignores the call and nothing answers it. Keeping only some would lose the rows of
      // the rest, so nothing is let go this time: a later drop does.
      if (keep.length > MAX_KEPT) return undefined;
      return link.drop(from, { ...argument, keep });
    },
  };
}
