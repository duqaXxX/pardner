/** The blanks and the line ends the pages read in a text, the cut of a commit's hash and the capital that opens a sentence. */

/** A space or a tab, taken off a text's ends with `trimEnds` of `src/text.ts`. */
export const SPACES = /[\p{Zs}\t]/u;

/** What the system reads as a line end. */
export const LINE_END = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;

/** A commit's hash cut to its first seven characters, as it is named. */
export const cutSha = (sha: string): string => sha.slice(0, 7);

/** `words` with its first character in capitals, for a code host's word that starts a sentence or a title. */
export const capital = (words: string): string => {
  const [first = "", ...rest] = words;
  return [first.toUpperCase(), ...rest].join("");
};
