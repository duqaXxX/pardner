/**
 * The recovery secret's text form (device pairing design 3.8), a port of the frozen app's
 * `RecoveryText.swift`: the 32-byte secret as a 256-bit big-endian number in 52 Crockford base32
 * digits, then Crockford's check symbol (the number mod 37), shown in groups of four. The digits are
 * 260 bits wide, so the first one is 0 or 1; a larger one is a value of 2^256 or more. Entry reads
 * case-insensitively, ignores hyphens and spaces, and takes I and L for 1 and O for 0. The check
 * symbols for 32 to 36 are `*`, `~`, `$`, `=` and `U`; the 32 data symbols have no I, L, O or U.
 * Spec: https://www.crockford.com/base32.html (Douglas Crockford, "Base 32", read 2026-11-20).
 *
 * One pure module with no import: the link parses what the person typed with it and the sheet's
 * page formats the key with it, so that the two cannot drift. The Swift version never held the
 * secret in a `String`; a JavaScript string cannot be wiped, which is the accepted case of the P1
 * design (O3). The module's own copy of the secret is held in two fixed arrays, never grown or
 * sliced: the digits array is zeroed before every return of `readRecoveryKey`, and the secret
 * it returns is the caller's to wipe (a refused one is zeroed here).
 */

/** Why a text is no recovery key, in the order the checks are made. */
export type RecoveryTextError = "bad-character" | "wrong-length" | "out-of-range" | "wrong-check";

const SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U";
const SIZE = 32;
const DIGITS = 52;
const SYMBOL_COUNT = DIGITS + 1;

/** The value of a typed character (0 to 36), with Crockford's reading of I, L and O, or -1. */
function value(char: string): number {
  const upper = char >= "a" && char <= "z" ? char.toUpperCase() : char;
  return SYMBOLS.indexOf(upper === "I" || upper === "L" ? "1" : upper === "O" ? "0" : upper);
}

/** The check symbol's value: the secret as a number, mod 37. */
const check = (bytes: Uint8Array): number =>
  bytes.reduce((acc, byte) => (acc * 256 + byte) % 37, 0);

/** The grouped text of a 32-byte secret: 13 groups of four and the check symbol, 66 characters. */
export function formatRecoveryKey(secret: Uint8Array): string {
  if (secret.length !== SIZE) throw new RangeError("a recovery secret is 32 bytes");
  const symbols: string[] = [];
  let [acc, bits] = [0, 4]; // the four zero bits that widen 256 to 260
  for (const byte of secret) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      symbols.push(SYMBOLS[(acc >> (bits - 5)) & 31] as string);
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  symbols.push(SYMBOLS[check(secret)] as string);
  return symbols.map((symbol, i) => (i % 4 === 0 && i > 0 ? `-${symbol}` : symbol)).join("");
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
  // two returns below). No test sees the array from outside, so the tests check the answers, and this is
  // safe because the array is a local that no closure, callback or return value holds.
  const digits = new Uint8Array(SYMBOL_COUNT);
  const refused = (error: RecoveryTextError) => {
    digits.fill(0);
    return { ok: false, error } as const;
  };
  let count = 0;
  for (const char of text) {
    if (char === "-" || char === " ") continue;
    const v = value(char);
    if (v < 0) return refused("bad-character");
    if (count === SYMBOL_COUNT) return refused("wrong-length");
    digits[count++] = v;
  }
  if (count !== SYMBOL_COUNT) return refused("wrong-length");
  // A check symbol (32 and up) is the last place's alone.
  for (let i = 0; i < DIGITS; i++) if ((digits[i] as number) >= 32) return refused("bad-character");
  if ((digits[0] as number) > 1) return refused("out-of-range");
  const secret = new Uint8Array(SIZE);
  let [acc, bits, written] = [digits[0] as number, 1, 0];
  for (let i = 1; i < DIGITS; i++) {
    acc = (acc << 5) | (digits[i] as number);
    bits += 5;
    while (bits >= 8) {
      secret[written++] = (acc >> (bits - 8)) & 0xff;
      bits -= 8;
    }
    acc &= (1 << bits) - 1;
  }
  const wrongCheck = check(secret) !== digits[DIGITS];
  digits.fill(0);
  if (wrongCheck) {
    secret.fill(0);
    return { ok: false, error: "wrong-check" };
  }
  return { ok: true, secret };
}
