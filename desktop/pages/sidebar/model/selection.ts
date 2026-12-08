/** The channel on screen and where the choice goes when it leaves (deletion design 3.8), ported from the Swift `MainWindow`. */
import type { Hex } from "../../shared/reading/ids.ts";
import type { SidebarChannel } from "../../shared/reading/sidebar-types.ts";

/** The chosen channel while it is held, else the one with the lowest id (`held` is by id), so that the window is never left on one that is gone. */
export const shownChannel = (
  chosen: Hex | undefined,
  held: readonly SidebarChannel[],
): Hex | undefined => (held.some((channel) => channel.id === chosen) ? chosen : held[0]?.id);

/** The channel to choose when `chosen` was in `before` and is not in `after`: the one above it that is left, else the first; none when it stays. */
export function above(
  chosen: Hex | undefined,
  before: readonly Hex[],
  after: readonly Hex[],
): Hex | undefined {
  if (chosen === undefined || after.includes(chosen)) return undefined;
  const at = before.indexOf(chosen);
  if (at < 0) return undefined;
  return before.slice(0, at).findLast((id) => after.includes(id)) ?? after[0];
}

/**
 * The channel to choose after the sidebar's order went from `before` to `after`, when a deletion took the channel on screen or the
 * arrangement named it as the Panels channel (`hidden`); none otherwise: one that left by a reset is no deletion (`erased`). On screen
 * is the chosen channel, or the lowest id when none is.
 */
export function afterDeletion({
  chosen,
  before,
  after,
  erased,
  hidden,
}: {
  chosen: Hex | undefined;
  before: readonly Hex[];
  after: readonly Hex[];
  erased: ReadonlySet<Hex>;
  hidden?: Hex | undefined;
}): Hex | undefined {
  const onScreen = chosen !== undefined && before.includes(chosen) ? chosen : [...before].sort()[0];
  if (onScreen === undefined || !(erased.has(onScreen) || onScreen === hidden)) return undefined;
  return above(onScreen, before, after);
}

/** Whether the choice is the Panels channel and no channel is left to move to: the window then shows none. */
export const leavesHidden = (
  chosen: Hex | undefined,
  hidden: Hex | undefined,
  after: readonly Hex[],
): boolean => chosen !== undefined && chosen === hidden && after.length === 0;
