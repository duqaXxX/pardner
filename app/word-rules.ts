/**
 * How the app reads a typed line as a word of the bot, with the bot's own parser: in any case, after blanks. A leaf with no import of
 * the contract, which the phone's filter (`host-interface.ts`) takes too.
 */
import { strip } from "../src/text.ts";
import {
  bareArgument,
  COMMAND_PREFIX,
  commandWord,
  parseCommand,
  WORD,
} from "../src/typed-command.ts";

/** The words the bot takes as its own only with nothing after them, as its parser reads them: followed by text they go to the agent. */
const BARE_ONLY: ReadonlySet<string> = new Set(
  Object.values(WORD).filter((word) => parseCommand(`/${word} x`)?.kind === "passthrough"),
);

/** The word `text` opens with, in lower case, and what follows it, as the bot reads them; none for a line that is no word. */
export function typedWord(text: string): { word: string; rest: string } | undefined {
  const line = strip(text);
  if (!line.startsWith(COMMAND_PREFIX)) return undefined;
  const word = commandWord(line.slice(COMMAND_PREFIX.length)).toLowerCase();
  return word === "" ? undefined : { word, rest: bareArgument(line, word) ?? "" };
}

/** Whether `text` is one of `words`, typed as the bot reads a word; a word of `bareOnly` is one only with nothing after it. */
export function isWordOf(
  words: ReadonlySet<string>,
  text: string,
  bareOnly: ReadonlySet<string> = BARE_ONLY,
): boolean {
  const typed = typedWord(text);
  return (
    typed !== undefined && words.has(typed.word) && (typed.rest === "" || !bareOnly.has(typed.word))
  );
}

// The agent's, which the bot answers beside the conversation; `cost` and `stats` are its other names of `usage`.
const AGENT_REPORTS = ["context", "usage", "cost", "stats"];
const ANSWER_WORDS: ReadonlySet<string> = new Set([
  ..."help guide status memory skills pardner".split(" "),
  ...AGENT_REPORTS,
]);
// `/pardner update` and `/pardner restart` make their offer in the channel.
const ANSWER_BARE_ONLY: ReadonlySet<string> = new Set([...BARE_ONLY, "pardner", ...AGENT_REPORTS]);

/**
 * Whether `text` is a word that only answers with a text, which the owner reads alone: the app asks it in the Panels channel and
 * draws the answer in a card (`ChatInbound.panelWord` of `src/chat/seam.ts`, the bot's side of it).
 */
export const isAnswerWord = (text: string): boolean =>
  isWordOf(ANSWER_WORDS, text, ANSWER_BARE_ONLY);
