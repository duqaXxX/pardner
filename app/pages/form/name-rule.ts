/**
 * How a channel's name is typed (decided 2026-11-22): Slack's rule, here strictly
 * ASCII (`a-z 0-9 - _`, 1 to `MAX_CHANNEL_NAME`). The field changes what is typed or pasted: uppercase to lowercase, a space
 * or a run of spaces to one `-`, an accented letter to its base letter, any other character is not inserted
 * and the line says what is allowed, and a paste is cut at that length with a notice. The protocol checks the same
 * rule for a channel's name.
 */
import { MAX_CHANNEL_NAME } from "../../../src/protocol/profile-rules.ts";

const NOT_ALLOWED = "Only a to z, 0 to 9, - and _ are allowed in a channel name.";
const CUT = `A channel name has at most ${MAX_CHANNEL_NAME} characters: the rest was cut.`;

// What Foundation's diacritic folding removes once a text is decomposed (measured on every code point,
// 2026-12-08): what only extends the character before it, and the skin tones. Most spacing marks stay.
const FOLDED = /[\p{Grapheme_Extend}\p{Emoji_Modifier}]/gu;
// A character as a person sees it: a joiner stays with the letter it follows.
const CHARACTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The name `typed` becomes, and the line to show when something was left out or cut. */
export function normalise(typed: string): { text: string; note?: string } {
  const folded = typed.normalize("NFD").replace(FOLDED, "").toLowerCase();
  let text = "";
  let dropped = false;
  let spaced = false;
  for (const { segment } of CHARACTERS.segment(folded)) {
    if (/^\p{White_Space}/u.test(segment)) {
      if (!spaced) text += "-";
      spaced = true;
    } else if (/^[a-z0-9_-]$/.test(segment)) {
      text += segment;
      spaced = false;
    } else dropped = true;
  }
  if (text.length > MAX_CHANNEL_NAME) return { text: text.slice(0, MAX_CHANNEL_NAME), note: CUT };
  return { text, note: dropped ? NOT_ALLOWED : undefined };
}
