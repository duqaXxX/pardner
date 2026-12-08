/** The channel on screen (the Swift `MainWindow`'s `channel` state): what the person or the window's opening chose, moved by a deletion. */
import { useCallback, useMemo, useState } from "react";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarSnapshot } from "../shared/reading/sidebar-types.ts";
import { afterDeletion, leavesHidden } from "../sidebar/model/selection.ts";
import { channelOrder, treeOf } from "../sidebar/model/tree.ts";
import type { LinkState } from "./state.ts";

/** The choice, none for no choice yet (`shownChannel` says what is then on screen), and the way to make it. */
export function useChoice(side: SidebarSnapshot, target: LinkState["target"]) {
  const { channels, arrangement, erased } = side;
  // The order the sidebar draws the channels in: what "the one above" is read from.
  const order = useMemo(
    () => channelOrder(treeOf(channels, arrangement.sections)),
    [channels, arrangement.sections],
  );
  const [held, set] = useState<{
    chosen?: Hex;
    order: readonly Hex[];
    target: LinkState["target"];
  }>({ order, target: undefined });
  // Adjusted while rendering, so that nothing is drawn or asked of a choice a deletion has passed.
  if (held.order !== order || held.target !== target) {
    const hidden = arrangement.panels;
    const { chosen, order: before } = held;
    const next =
      held.target !== target
        ? target?.channel
        : (afterDeletion({ chosen, before, after: order, erased, hidden }) ??
          (leavesHidden(chosen, hidden, order) ? undefined : chosen));
    set({ ...(next !== undefined && { chosen: next }), order, target });
  }
  const choose = useCallback((chosen: Hex) => set((now) => ({ ...now, chosen })), []);
  return [held.chosen, choose] as const;
}
