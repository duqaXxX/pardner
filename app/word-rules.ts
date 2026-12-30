/**
 * How the app reads a typed line as a word of the bot, as the bot does: in any case, after blanks. A leaf with no import of the
 * contract, which the phone's filter (`host-interface.ts`) takes too.
 */
import { PY_SPACE } from "../src/text.ts";

/** The words the bot takes as its own only with nothing after them: followed by text they go to the agent. */
const BARE_ONLY: ReadonlySet<string> = new Set(
  "guide status stop memory skills terminal".split(" "),
);
const WORD_AND_REST = new RegExp(`^[${PY_SPACE}]*/([^${PY_SPACE}]+)[${PY_SPACE}]*([\\s\\S]*)$`);

/** Whether `text` is one of `words`, typed as the bot reads a word; a word of `bareOnly` is one only with nothing after it. */
export function isWordOf(
  words: ReadonlySet<string>,
  text: string,
  bareOnly: ReadonlySet<string> = BARE_ONLY,
): boolean {
  const [, word, rest] = WORD_AND_REST.exec(text) || [];
  if (word === undefined) return false;
  const name = word.toLowerCase();
  return words.has(name) && (rest === "" || !bareOnly.has(name));
}

const ANSWER_WORDS: ReadonlySet<string> = new Set(
  "help guide status memory skills pardner".split(" "),
);
// `/pardner update` and `/pardner restart` make their offer in the channel.
const ANSWER_BARE_ONLY: ReadonlySet<string> = new Set([...BARE_ONLY, "pardner"]);

/**
 * Whether `text` is a word that only answers with a text, which the owner reads alone: the app asks it in the Panels channel and
 * draws the answer in a card (`ChatInbound.panelWord` of `src/chat/seam.ts`, the bot's side of it).
 */
export const isAnswerWord = (text: string): boolean =>
  isWordOf(ANSWER_WORDS, text, ANSWER_BARE_ONLY);
