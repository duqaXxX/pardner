/** A recovery key as a person writes it, for the tests that type or read one: no page writes this text. */
import { RECOVERY_SYMBOLS, recoverySymbols } from "../../app/recovery-text.ts";

/** The grouped text of a 32-byte secret: 13 groups of four and the check symbol, 66 characters. */
export function formatRecoveryKey(secret: Uint8Array): string {
  const symbols = recoverySymbols(secret);
  const text = Array.from(
    symbols,
    (value, i) => `${i % 4 === 0 && i > 0 ? "-" : ""}${RECOVERY_SYMBOLS.charAt(value)}`,
  ).join("");
  symbols.fill(0);
  return text;
}
