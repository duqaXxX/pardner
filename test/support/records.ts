/** The packed lists of `Kept` for a test: made from values, and read back as values. `deepEqual` sees nothing inside a `Records`. */
import { concat } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Kept } from "../../src/protocol/reading.ts";
import {
  ID_SIZE,
  ITEM_SIZE,
  itemOf,
  itemRecord,
  type KeptItem,
  Records,
} from "../../src/protocol/records.ts";

export const idRecords = (ids: readonly Bytes[]): Records => Records.of(ID_SIZE, concat(ids));
export const itemRecords = (items: readonly KeptItem[]): Records =>
  Records.of(ITEM_SIZE, concat(items.map(itemRecord)));

const list = (size: number, held: Records | Bytes): Bytes[] => {
  const records = held instanceof Records ? held : Records.of(size, held);
  return Array.from({ length: records.length }, (_, i) => Uint8Array.from(records.at(i)));
};

/** The ids of a list, or of the bytes a write holds. */
export const idList = (ids: Records | Bytes): Bytes[] => list(ID_SIZE, ids);
/** The items of a list, or of the bytes a write holds. */
export const itemList = (items: Records | Bytes): KeptItem[] => list(ITEM_SIZE, items).map(itemOf);

/** A copy, as a store would give it back: `structuredClone` cannot copy a `Records`. */
export const copyKept = ({ ids, items, ...rest }: Kept): Kept => ({
  ...structuredClone(rest),
  ids: Records.of(ID_SIZE, ids.since(0)),
  items: Records.of(ITEM_SIZE, items.since(0)),
});
