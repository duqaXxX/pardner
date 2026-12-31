/** Design 3.12: a head given back, decided on the head alone, in the order of the model's `Relay.upload`. */
import { bytesEqual } from "../protocol/bytes.ts";
import type { Bytes } from "../protocol/platform.ts";
import type { RelayHead } from "../protocol/proofs.ts";
import type { RelayKeys } from "./directory.ts";
import type { PlacedList } from "./placed.ts";

/** `refused` stops nothing; `closed` is a head the sequence does not hold, which differs at `first`. */
export type Given = { verdict: "refused" | "accepted" } | { verdict: "closed"; first: number };

/**
 * A head this relay did not mark is refused. One it marked that the sequence does not hold
 * (shorter than `n`, or another running hash at `n`) means the directory was put back by hand. The
 * length is checked before the hash, so that a head longer than the sequence is not compared with
 * the hash at its end.
 */
export function giveBack(
  keys: Pick<RelayKeys, "marked">,
  placed: Pick<PlacedList, "length" | "chainOver">,
  head: RelayHead,
  mark: Bytes,
): Given {
  if (!keys.marked(head, mark)) return { verdict: "refused" };
  if (head.n > placed.length) return { verdict: "closed", first: placed.length };
  return bytesEqual(placed.chainOver(head.n), head.chain)
    ? { verdict: "accepted" }
    : { verdict: "closed", first: head.n };
}
