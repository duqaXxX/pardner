/**
 * Whether the column's list is kept at its end, decided from its positions alone (P4 plan 4.1). The `Scroller` reads them and moves
 * the list.
 */

/** A gap of a point or less is the end. */
export const atEnd = (top: number, end: number): boolean => end - top <= 1;

/** What a scroll finds. */
export interface Positions {
  /** Where the list stands, and its end now. */
  readonly top: number;
  readonly end: number;
  /** The position last seen or set. */
  readonly lastTop: number;
  /** The end as the size observer last read it. */
  readonly lastEnd: number;
}

/** Whether the list is followed after a scroll, `following` being whether it was before. */
export function follows(following: boolean, { top, end, lastTop, lastEnd }: Positions): boolean {
  if (atEnd(top, end)) return true;
  // The gap alone does not say that the reader left: a pin's own event comes a frame later, when more may have arrived.
  if (following) return top >= lastTop - 0.5;
  return top >= Math.min(lastEnd, end) - 1;
}
