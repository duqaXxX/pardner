/** Where a tab dragged inside its strip lands: the place among the tabs, and the index it ends at. */

/** The place a dragged tab takes among the tabs `boxes` (their `left` and `width`, in order) at the pointer's `x`: the count of tabs whose middle lies left of it. */
export const slotAt = (boxes: readonly { left: number; width: number }[], x: number): number =>
  boxes.filter(({ left, width }) => left + width / 2 < x).length;

/** The index the tab at `from` has once it is put in `slot`, which counts the places before the tabs, itself among them. */
export const indexAfter = (from: number, slot: number): number => (slot > from ? slot - 1 : slot);
