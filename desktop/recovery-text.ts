/**
 * The recovery secret's text form (device pairing design 3.8), a port of the frozen app's
 * `RecoveryText.swift`: the 32-byte secret as a 256-bit big-endian number in 52 Crockford base32
 * digits, then Crockford's check symbol (the number mod 37), shown in groups of four. The digits are
 * 260 bits wide, so the first one is 0 or 1; a larger one is a value of 2^256 or more. Entry reads
 * case-insensitively, ignores hyphens and spaces, and takes I and L for 1 and O for 0. The check
 * symbols for 32 to 36 are `*`, `~`, `$`, `=` and `U`; the 32 data symbols have no I, L, O or U.
 * Spec: https://www.crockford.com/base32.html (Douglas Crockford, "Base 32", read 2026-11-20).
 *
 * One pure module with no import: the link parses what the person typed with it, and the pages
 * draw and compare the key with it, so that the two cannot drift. The pages take and give symbol
 * values in byte arrays (`recoverySymbols`, `readRecoverySymbols`) and never a string of the secret
 * (P9 design 4.3). A JavaScript string cannot be wiped, which is the accepted case of the P1 design
 * (O3). The module's own copy of the secret is held in fixed arrays, never grown or sliced: the
 * digits array is zeroed before every return of `readRecoveryKey`, and the secret a read returns is
 * the caller's to wipe (a refused one is zeroed here).
 */

/** Why a text is no recovery key, in the order the checks are made. */
export type RecoveryTextError = "bad-character" | "wrong-length" | "out-of-range" | "wrong-check";

/** The 37 symbols by their value: the 32 data symbols, then the five of the check alone. */
export const RECOVERY_SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U";
const SIZE = 32;
const DIGITS = 52;
/** The symbols of a key: its digits and the check symbol. */
export const RECOVERY_SYMBOL_COUNT = DIGITS + 1;

/** The value of one typed character (0 to 36), with Crockford's reading of I, L and O, or -1. */
export function symbolValue(char: string): number {
  const upper = char >= "a" && char <= "z" ? char.toUpperCase() : char;
  return RECOVERY_SYMBOLS.indexOf(
    upper === "I" || upper === "L" ? "1" : upper === "O" ? "0" : upper,
  );
}

/** The check symbol's value: the secret as a number, mod 37. */
const check = (bytes: Uint8Array): number =>
  bytes.reduce((acc, byte) => (acc * 256 + byte) % 37, 0);

/** The 53 symbol values that show a 32-byte secret, in an array of their own, the caller's to wipe. */
export function recoverySymbols(secret: Uint8Array): Uint8Array {
  if (secret.length !== SIZE) throw new RangeError("a recovery secret is 32 bytes");
  const symbols = new Uint8Array(RECOVERY_SYMBOL_COUNT);
  let [acc, bits, written] = [0, 4, 0]; // the four zero bits that widen 256 to 260
  for (const byte of secret) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      symbols[written++] = (acc >> (bits - 5)) & 31;
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  symbols[written] = check(secret);
  return symbols;
}

/** The grouped text of a 32-byte secret: 13 groups of four and the check symbol, 66 characters. No page calls it. */
export function formatRecoveryKey(secret: Uint8Array): string {
  const symbols = recoverySymbols(secret);
  const text = Array.from(
    symbols,
    (value, i) => `${i % 4 === 0 && i > 0 ? "-" : ""}${RECOVERY_SYMBOLS.charAt(value)}`,
  ).join("");
  symbols.fill(0);
  return text;
}

/**
 * The secret that typed symbol values hold, in an array of its own, or what is wrong with them. No
 * string is made, `values` is left as it is, and the caller wipes the secret.
 */
export function readRecoverySymbols(
  values: Uint8Array,
): { ok: true; secret: Uint8Array } | { ok: false; error: RecoveryTextError } {
  const refused = (error: RecoveryTextError) => ({ ok: false, error }) as const;
  if (values.length !== RECOVERY_SYMBOL_COUNT) return refused("wrong-length");
  // A check symbol (32 and up) is the last place's alone.
  for (let i = 0; i < DIGITS; i++) if ((values[i] as number) >= 32) return refused("bad-character");
  if ((values[0] as number) > 1) return refused("out-of-range");
  const secret = new Uint8Array(SIZE);
  let [acc, bits, written] = [values[0] as number, 1, 0];
  for (let i = 1; i < DIGITS; i++) {
    acc = (acc << 5) | (values[i] as number);
    bits += 5;
    while (bits >= 8) {
      secret[written++] = (acc >> (bits - 8)) & 0xff;
      bits -= 8;
    }
    acc &= (1 << bits) - 1;
  }
  if (check(secret) !== values[DIGITS]) {
    secret.fill(0);
    return refused("wrong-check");
  }
  return { ok: true, secret };
}

/**
 * The secret a typed or pasted text holds, in an array of its own, or what is wrong with it. A
 * character that is no symbol, hyphen or space is refused as met, so a text of any length is judged
 * in one pass; a text that holds more than 53 symbols is refused as long without a look at the rest.
 */
export function readRecoveryKey(
  text: string,
): { ok: true; secret: Uint8Array } | { ok: false; error: RecoveryTextError } {
  // One fixed array, walked by index and never copied, grown or sliced: a `push` or a `slice` would leave
  // copies of the digits that `fill(0)` cannot reach. It is zeroed before every return (`refused` and the
  // return below). No test sees the array from outside, so the tests check the answers, and this is
  // safe because the array is a local that no closure, callback or return value holds.
  const digits = new Uint8Array(RECOVERY_SYMBOL_COUNT);
  const refused = (error: RecoveryTextError) => {
    digits.fill(0);
    return { ok: false, error } as const;
  };
  let count = 0;
  for (const char of text) {
    if (char === "-" || char === " ") continue;
    const v = symbolValue(char);
    if (v < 0) return refused("bad-character");
    if (count === RECOVERY_SYMBOL_COUNT) return refused("wrong-length");
    digits[count++] = v;
  }
  if (count !== RECOVERY_SYMBOL_COUNT) return refused("wrong-length");
  const read = readRecoverySymbols(digits);
  digits.fill(0);
  return read;
}
