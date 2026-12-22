/**
 * Where the link's log words go on this Mac: its error output. The words are a closed list
 * (`app/link/log.ts`), and no other line of the link leaves its process.
 */
import type { LogWord } from "../../app/link/log.ts";

/** Writes the line of `word`. */
export function writeLog(word: LogWord): void {
  console.error(`pardner link: ${word}`);
}
