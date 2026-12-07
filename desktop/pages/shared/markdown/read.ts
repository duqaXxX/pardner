/**
 * The entry the view calls (`MarkdownBlocks.read`, design 2.6): `parse` kept by its text, since a row is drawn
 * again each time it scrolls into view and the parse costs a few milliseconds.
 */
import { parse } from "./parse.ts";
import { type Decision, MOST_CHARACTERS } from "./tree.ts";

/** How many decisions are kept; the one unused longest goes first (the Swift cache's `countLimit`). */
export const MOST_CACHED = 500;
/**
 * How many characters the kept keys add up to: 500 texts of 64,000 would hold 32 to 64 MB (measured 2026-12-07 with dense
 * texts), so the count alone does not bound the memory.
 */
export const MOST_KEPT_CHARACTERS = 2_000_000;
/** A text over four times the cap is refused whatever it holds, which costs nothing to repeat: keeping its key would cost memory. */
const LONGEST_KEPT = 4 * MOST_CHARACTERS;

const kept = new Map<string, Decision>();
let characters = 0;

/** The decision for `text`: parsed once while it stays among the most recent `MOST_CACHED` texts and `MOST_KEPT_CHARACTERS` characters. */
export function read(text: string): Decision {
  const hit = kept.get(text);
  if (hit !== undefined) {
    // A Map iterates in insertion order: moving the key to the end makes the first one the least recently used.
    kept.delete(text);
    kept.set(text, hit);
    return hit;
  }
  const decision = parse(text);
  if (text.length > LONGEST_KEPT) return decision;
  kept.set(text, decision);
  characters += text.length;
  for (const oldest of kept.keys()) {
    if (kept.size <= MOST_CACHED && characters <= MOST_KEPT_CHARACTERS) break;
    kept.delete(oldest);
    characters -= oldest.length;
  }
  return decision;
}
