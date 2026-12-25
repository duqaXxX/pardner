/** The blanks and the line ends the pages read in a text. */

/** A space or a tab, taken off a text's ends with `trimEnds` of `src/text.ts`. */
export const SPACES = /[\p{Zs}\t]/u;

/** What the system reads as a line end. */
export const LINE_END = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
