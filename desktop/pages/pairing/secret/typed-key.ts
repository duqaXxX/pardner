/**
 * A recovery key as it is typed, one key at a time (P9 design 4.3; the frozen app's `KeyCaptureView` and `RecoveryEntry`): the
 * symbols' values in one fixed array, and no string of them. The sheet's typed-back key and the key typed to recover are both
 * this, drawn by `typed-key-field.tsx`.
 */
import { RECOVERY_SYMBOL_COUNT, symbolValue } from "../../../recovery-text.ts";

/** What a `keydown` says, with `isComposing` from its native event. */
export interface Pressed {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  isComposing?: boolean;
}

/** The symbols of a typed recovery key, held as values in one array that a wipe zeroes. */
export function createTypedKey() {
  const symbols = new Uint8Array(RECOVERY_SYMBOL_COUNT);
  let count = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    count: () => count,
    /** The values typed: a view of the one array, no copy, so a wipe zeroes it too. */
    values: () => symbols.subarray(0, count),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** One `keydown`. True when the field took it; what it did not take passes on. */
    press({ key, metaKey, ctrlKey, isComposing }: Pressed): boolean {
      if (isComposing || metaKey || ctrlKey) return false;
      if (key === "Backspace" || key === "Delete") {
        if (count > 0) {
          symbols[--count] = 0;
          changed();
        }
        return true;
      }
      // Return, Escape, Tab, the arrows and a modifier pressed alone are named by more than one character.
      if (key.length !== 1) return false;
      const value = symbolValue(key); // a hyphen, a space and every other character have none
      if (value >= 0 && count < symbols.length) {
        symbols[count++] = value;
        changed();
      }
      return true;
    },
    wipe() {
      symbols.fill(0);
      if (count === 0) return;
      count = 0;
      changed();
    },
  };
}

export type TypedKey = ReturnType<typeof createTypedKey>;
