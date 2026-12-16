/** The channel on screen: what the person or the window's opening chose, moved by a deletion, and at launch the one last on screen, under the sessions board. */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarChannel, SidebarSnapshot } from "../shared/reading/sidebar-types.ts";
import { afterDeletion, leavesHidden } from "../sidebar/model/selection.ts";
import { channelOrder, treeOf } from "../sidebar/model/tree.ts";
import type { LinkState } from "./state.ts";

/** What the hook holds between renders: the choice, the order and target it was last adjusted to, and whether the start has ended. */
export interface Held {
  readonly chosen?: Hex;
  readonly order: readonly Hex[];
  readonly target: LinkState["target"];
  /** The start cover has lifted: after it no stored channel is taken, so that no jump is ever seen. */
  readonly closed: boolean;
}

/** What a render knows: the sidebar's order and channels, the window's target, the channel stored on this Mac, and whether the start has ended. */
export interface Inputs {
  readonly order: readonly Hex[];
  readonly target: LinkState["target"];
  readonly channels: readonly SidebarChannel[];
  readonly erased: ReadonlySet<Hex>;
  readonly hidden: Hex | undefined;
  readonly stored: string | undefined;
  readonly closed: boolean;
}

/**
 * The state after a render: a deletion, a new target or the stored channel move the choice; the same object when nothing does. The
 * stored channel is taken while nothing is chosen, no target is open and the start has not ended, once this pairing holds it.
 */
export function advance(held: Held, now: Inputs): Held {
  const { order, target, channels, erased, hidden, stored } = now;
  const changed = held.order !== order || held.target !== target;
  let chosen = held.chosen;
  if (changed) {
    const { order: before } = held;
    chosen =
      held.target !== target
        ? target?.channel
        : (afterDeletion({ chosen, before, after: order, erased, hidden }) ??
          (leavesHidden(chosen, hidden, order) ? undefined : chosen));
  }
  const closed = held.closed || now.closed;
  if (
    chosen === undefined &&
    target === undefined &&
    !closed &&
    channels.some((channel) => channel.id === stored)
  )
    chosen = stored as Hex;
  if (!changed && chosen === held.chosen && closed === held.closed) return held;
  return { ...(chosen !== undefined && { chosen }), order, target, closed };
}

/**
 * The choice, none for no choice yet (`shownChannel` says what is then on screen), and the way to make it. `stored` is the channel last
 * on screen on this Mac and `remember` keeps the choice there; `ended` is that the start cover has lifted.
 */
export function useChoice(
  side: SidebarSnapshot,
  target: LinkState["target"],
  last: { stored: string | undefined; remember: (channel: Hex) => void; ended: boolean },
) {
  const { channels, arrangement, erased } = side;
  // The order the sidebar draws the channels in: what "the one above" is read from.
  const order = useMemo(
    () => channelOrder(treeOf(channels, arrangement.sections)),
    [channels, arrangement.sections],
  );
  const [held, set] = useState<Held>({ order, target: undefined, closed: false });
  // Adjusted while rendering, so that nothing is drawn or asked of a choice a deletion has passed.
  const next = advance(held, {
    order,
    target,
    channels,
    erased,
    hidden: arrangement.panels,
    stored: last.stored,
    closed: last.ended,
  });
  if (next !== held) set(next);
  const choose = useCallback((chosen: Hex) => set((now) => ({ ...now, chosen })), []);
  // Whatever comes on screen is remembered: a pick, a target, a deletion's move.
  const { remember } = last;
  useEffect(() => {
    if (held.chosen !== undefined) remember(held.chosen);
  }, [held.chosen, remember]);
  return [held.chosen, choose] as const;
}
