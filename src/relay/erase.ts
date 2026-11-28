/**
 * Duty 7, Erase (deletion design 3.5), the files' side: the sequence decides what the deletions
 * placed and not erased yet cover, and the files are written again before this returns. Run by the
 * handler of a deletion and by a start, which is how a stop in the middle is made good.
 */
import { fsyncSync } from "node:fs";
import type { Serving } from "./proofs.ts";

/** Writes the files again without what the deletions cover. */
export function erase(
  s: Pick<Serving, "seq" | "journal" | "seals" | "blobs" | "rounds" | "dir" | "lock">,
): void {
  const { tombstones, channels } = s.seq.erase();
  if (tombstones.size === 0 && channels.length === 0) return;
  // The deletion's own record reaches the disk first: a rename of the seals must not outrun it.
  s.rounds.guard("journal", () => fsyncSync(s.journal.fd));
  // Renamed before the journal: a stop between the two leaves a journal that is erased again at the start.
  s.seals.drop(s.dir, s.lock, channels);
  if (tombstones.size > 0) s.journal.rewrite(s.dir, s.lock, tombstones);
  s.blobs.sweep();
}
