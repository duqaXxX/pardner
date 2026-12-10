/**
 * What the recovery key's sheet does, apart from drawing (P9 design 4.3; the frozen app's `RecoverySheetModel`): the key's bytes,
 * the typed-back key, when `Confirm` is possible, the one answer, the print of the public part and the wipe. The key is lent as
 * symbol values, made for one call and zeroed after it; there is no string of it. The link ends the sheet by changing the phase,
 * so a sheet that goes away answers nothing: only `Cancel`, Escape and `Confirm` answer.
 */
import type { HostApi } from "../../../host-interface.ts";
import { recoverySymbols } from "../../../recovery-text.ts";
import { createTypedKey } from "./typed-key.ts";

export type SheetHost = Pick<
  HostApi,
  "recoveryKey" | "sheetAnswer" | "printWindow" | "writeClipboard"
>;

export interface SheetState {
  /** The key's bytes are held: it can be drawn and compared. */
  readonly shown: boolean;
  /** The answer was sent. */
  readonly answered: boolean;
  /** A print is asked and not answered: the key is not drawn, and no second print is asked. */
  readonly printing: boolean;
}

/** The recovery key sheet: the key lent to be drawn, the key typed back, and the one answer. */
export function createSheet(host: SheetHost) {
  const typed = createTypedKey();
  let secret: Uint8Array | undefined;
  let asked = false;
  let closed = false;
  let state: SheetState = { shown: false, answered: false, printing: false };
  const listeners = new Set<() => void>();
  const put = (change: Partial<SheetState>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };

  /** Runs `body` on the key's 53 symbol values; `undefined` with no key. */
  function withSymbols<T>(body: (symbols: Uint8Array) => T): T | undefined {
    if (!secret) return undefined;
    const symbols = recoverySymbols(secret);
    try {
      return body(symbols);
    } finally {
      symbols.fill(0);
    }
  }

  /** Whether the whole key is typed as shown. All 53 places are compared, with no early exit. */
  function matches(): boolean {
    const values = typed.values();
    return (
      withSymbols((symbols) => {
        let difference = values.length ^ symbols.length;
        for (let i = 0; i < symbols.length; i++)
          difference |= (symbols[i] as number) ^ (values[i] ?? 0);
        return difference === 0;
      }) === true
    );
  }

  function answer(confirmed: boolean) {
    if (closed || state.answered) return;
    put({ answered: true });
    // A request that failed answered nothing: the person may answer again.
    void host.sheetAnswer({ confirmed }).catch(() => put({ answered: false }));
  }

  return {
    typed,
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    withSymbols,
    matches,
    /** Asks for the key, once. A `null` answer or a failure leaves the sheet with none, and `Confirm` off. */
    open() {
      if (asked) return;
      asked = true;
      void host.recoveryKey().then(
        (key) => {
          if (closed) return void key?.fill(0);
          if (!key) return;
          secret = key;
          put({ shown: true });
        },
        () => {},
      );
    },
    confirm() {
      if (matches()) answer(true);
    },
    cancel: () => answer(false),
    /** `Copy` of the public part. */
    copy(text: string) {
      void host.writeClipboard({ text }).catch(() => {});
    },
    /**
     * `Print` of the public part. `commit` draws the sheet without its key before the print is asked, so the key is not in the
     * document that is printed; the answer, when the job ends, brings the key back and nothing else waits for it.
     */
    print(commit: (change: () => void) => void) {
      if (closed || state.printing) return;
      commit(() => put({ printing: true }));
      const done = () => put({ printing: false });
      void host.printWindow().then(done, done);
    },
    /** The sheet is gone: the bytes and the typed values are zeroed. */
    close() {
      closed = true;
      secret?.fill(0);
      secret = undefined;
      typed.wipe();
    },
  };
}

export type Sheet = ReturnType<typeof createSheet>;
