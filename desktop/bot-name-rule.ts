/**
 * What a bot's display name and description may hold (`BotNameRule.swift`; bot handle and display name
 * design, 3). The name follows the rule of the bot's own handle: 1 to 32 code points, no `@`, NFC, no
 * hidden, control, format or separator character, no space at either end, and no brand of the agent's
 * (invariant 6). The description is one line of 1 to 120 code points under the same character rule, with
 * no brand check: it is no name.
 */

/** The agent's brand words, which no bot's name may hold (`test/agent/claude/brand.test.ts` compares the two lists). */
export const BRAND = ["Claude Code"];
const NAME_LIMIT = 32;
const DESCRIPTION_LIMIT = 120;

export const NAME_RULE =
  "Use 1 to 32 characters, with no @, no hidden character and no space at either end.";
export const DESCRIPTION_RULE = "Use one line of up to 120 characters, with no hidden character.";

// The control, format and line or paragraph separator categories, and a lone surrogate.
const REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
// The code points that render as nothing, as the protocol lists them (`hiddenInName` of
// `src/protocol/name-rule.ts`): written, not asked of the engine's tables.
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];
const SPACE = /\p{White_Space}/u;

/**
 * A field as the rule and the store read it: composed (NFC), so that a name pasted in decomposed form is
 * the name it looks like, then trimmed of white space.
 */
export function composed(text: string): string {
  const whole = text.normalize("NFC");
  // Walked from each end: a pattern anchored at the end costs the square of a long run of spaces.
  let start = 0;
  let end = whole.length;
  while (start < end && SPACE.test(whole.charAt(start))) start++;
  while (end > start && SPACE.test(whole.charAt(end - 1))) end--;
  return whole.slice(start, end);
}

function fits(text: string, most: number): boolean {
  if (text.startsWith(" ") || text.endsWith(" ") || text.normalize("NFC") !== text) return false;
  let count = 0;
  for (const character of text) {
    const point = character.codePointAt(0) as number;
    if (++count > most || REFUSED.test(character)) return false;
    if (INVISIBLE.some(([from, to]) => point >= from && point <= to)) return false;
  }
  return true;
}

/** How a bot's configuration folds a word to find a brand in it. */
const folded = (text: string) => text.toLowerCase().replace(/[\p{White_Space}._-]/gu, "");

/** The line a name breaks, or nothing: an empty one is a cleared field, which goes back to the handle. */
export function nameProblem(text: string): string | undefined {
  if (text === "") return undefined;
  if (!fits(text, NAME_LIMIT) || text.includes("@")) return NAME_RULE;
  const held = BRAND.find((word) => folded(text).includes(folded(word)));
  return held === undefined ? undefined : `A bot's name may not hold “${held}”.`;
}

/** The line a description breaks, or nothing when it is good or empty. */
export function descriptionProblem(text: string): string | undefined {
  return text === "" || fits(text, DESCRIPTION_LIMIT) ? undefined : DESCRIPTION_RULE;
}
