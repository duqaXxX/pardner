/**
 * Crockford's base32 (crockford.com/base32.html, read 2026-11-20), as the recovery key and the code of an entry are shown and typed.
 * It imports types alone, so that a page may draw with it.
 */
import type { Bytes } from "./platform.ts";

/** The 37 symbols by their value: the 32 data symbols, then the five of a check symbol alone. */
export const SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U";

/** The value of one typed character (0 to 36), with Crockford's reading of I, L and O, or -1. */
export function symbolValue(char: string): number {
  const upper = char >= "a" && char <= "z" ? char.toUpperCase() : char;
  return SYMBOLS.indexOf(upper === "I" || upper === "L" ? "1" : upper === "O" ? "0" : upper);
}

/** What may stand between the symbols of a typed code, an entry's and a recovery key's alike: a hyphen or a space. */
export const isSeparator = (char: string): boolean => char === "-" || char === " ";

/** An entry's code as it is shown: its 13 symbols in groups of 4, 4 and 5 (entry design 2). */
export function entryCodeText(code: Bytes): string {
  const text = Array.from(code, (value) => SYMBOLS.charAt(value)).join("");
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8)}`;
}

/** How many symbols an entry's code has. */
export const ENTRY_CODE_LENGTH = 13;

/** Whether `code` is an entry code's values: 13 data symbols. */
export const isEntryCode = (code: Bytes): boolean =>
  code.length === ENTRY_CODE_LENGTH && code.every((value) => value < 32);

/** The 13 values of a typed code, separators ignored; undefined while it does not read as one. */
export function readEntryCode(typed: string): Bytes | undefined {
  // A longer text is no code, and is not walked.
  if (typed.length > 64) return undefined;
  const values = Array.from(typed)
    .filter((char) => !isSeparator(char))
    .map(symbolValue);
  const code = Uint8Array.from(values); // a character that is no symbol, -1, is 255 here
  return isEntryCode(code) ? code : undefined;
}
