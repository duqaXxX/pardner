/** The relay's `result` codes, by name. It imports nothing, as `kinds.ts`. */

/** The codes of design 6.7 that a duty of the relay answers; a `ring` has its own beside accepted (`RING_CODE`). */
export const Code = {
  accepted: 0,
  refused: 1,
  position: 2,
  closed: 3,
  ended: 4,
  removed: 5,
  missing: 7,
  tooLarge: 8,
  gone: 9,
  /** A head given back that the sequence does not hold: the relay failed closed (6.5). */
  putBack: 11,
  /** The item is covered by a deletion, or its channel is deleted (deletion design 3.5, point 5). */
  deleted: 12,
} as const;
