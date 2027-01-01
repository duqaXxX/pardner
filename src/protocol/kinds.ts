/** The kinds of an item of the relay's sequence, by name, as their bytes on the wire. It imports nothing, so a module that reads a kind loads nothing with it. */

/** The kinds of an item: the ones a `submit` frame carries, and the tombstone, which only a journal, an `item` and a `got` hold. */
export const ITEM = {
  device: 1,
  member: 2,
  epoch: 3,
  message: 4,
  tombstone: 5,
  deletion: 6,
} as const;

/** The item kinds a `submit` frame carries: all but the tombstone, which the relay alone writes. */
export type SubmitKind = Exclude<(typeof ITEM)[keyof typeof ITEM], typeof ITEM.tombstone>;
