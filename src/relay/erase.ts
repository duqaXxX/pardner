/**
 * Duty 7, Erase (deletion design 3.5): the sequence decides what the deletions
 * placed and not erased yet cover, and before this returns nobody is served any of it. Its bytes leave the journal
 * with `Journal.rewrite`, which the caller starts after. Run by the
 * handler of a deletion and by a start, which is how a stop in the middle is made good.
 */
import type { Serving } from "./proofs.ts";

/** Makes what the deletions cover tombstones, and writes the seals file again without their channels'. */
export function erase(
  s: Pick<Serving, "seq" | "journal" | "seals" | "blobs" | "dir" | "lock">,
): void {
  const { tombstones, channels } = s.seq.erase();
  if (tombstones.size === 0 && channels.length === 0) return;
  // The deletion's own record reaches the disk first: a rename of the seals must not outrun it.
  s.journal.flush();
  // Renamed before the journal is: a stop between the two leaves a journal that is erased again at the start.
  s.seals.drop(s.dir, s.lock, channels);
  if (tombstones.size > 0) s.journal.erase(tombstones);
  s.blobs.sweep();
}
