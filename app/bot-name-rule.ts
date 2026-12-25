/**
 * What a bot's display name and description may hold (bot handle and display name
 * design, 3). The name follows the rule of the bot's own handle: 1 to 32 code points, no `@`, NFC, no
 * hidden, control, format or separator character, no space at either end, and no brand of the agent's
 * (invariant 6). The description is one line of 1 to 120 code points under the same character rule, with
 * no brand check: it is no name.
 */

import { hiddenInName } from "../src/protocol/name-rule.ts";
import { trimEnds } from "../src/text.ts";

/** The agent's brand words, which no bot's name may hold (`test/agent/claude/brand.test.ts` compares the two lists). */
export const BRAND = ["Claude Code"];
const NAME_LIMIT = 32;
const DESCRIPTION_LIMIT = 120;

export const NAME_RULE =
  "Use 1 to 32 characters, with no @, no hidden character and no space at either end.";
export const DESCRIPTION_RULE = "Use one line of up to 120 characters, with no hidden character.";

// The control, format and line or paragraph separator categories, and a lone surrogate: stricter than the protocol's `hiddenInName`,
// which adds the other code points that render as nothing.
const REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
const SPACE = /\p{White_Space}/u;

/**
 * A field as the rule and the store read it: composed (NFC), so that a name pasted in decomposed form is
 * the name it looks like, then trimmed of white space.
 */
export function composed(text: string): string {
  return trimEnds(text.normalize("NFC"), SPACE);
}

function fits(text: string, most: number): boolean {
  if (text.startsWith(" ") || text.endsWith(" ") || text.normalize("NFC") !== text) return false;
  let count = 0;
  for (const character of text) {
    const point = character.codePointAt(0) as number;
    if (++count > most || REFUSED.test(character) || hiddenInName(point)) return false;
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
