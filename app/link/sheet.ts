/**
 * The recovery key's two ways through the link (P1 design 2.2, O2, O3): the one on the sheet, given
 * to the page as bytes while it is shown, and the one a person types. The platform asks for either in
 * one synchronous call, so the key to show is taken from it first and shown after, and the typed one
 * is asked first and handed over after.
 */
import type { RecoveryPerson } from "../../src/platform-js/platform.ts";
import { noBytes } from "../../src/protocol/bytes.ts";
import { readRecoveryKey } from "../recovery-text.ts";

/**
 * How a sheet or an entry ended: the person's yes (a key typed that reads), their no (a key that does
 * not read included), `pairing:cancel`, or `stopped`, where the caller does nothing at all: the app
 * quits or what it asked for is over, and nothing is to be erased or said.
 */
export type Answered = "confirmed" | "declined" | "cancelled" | "stopped";

/** The one sheet or entry a person is asked at a time, and the key each holds until it is used or wiped. */
export function createAsks() {
  let waiting: { is: "sheet" | "entry"; done: (answered: Answered) => void } | undefined;
  let shown: Uint8Array | undefined;
  let typed: Uint8Array | undefined;

  const wipe = () => {
    shown?.fill(0);
    typed?.fill(0);
    shown = typed = undefined;
  };
  function end(answered: Answered): void {
    const ended = waiting;
    waiting = undefined;
    if (ended?.is === "sheet") {
      shown?.fill(0);
      shown = undefined;
    }
    ended?.done(answered);
  }
  function wait(is: "sheet" | "entry"): Promise<Answered> {
    end("stopped"); // one at a time
    return new Promise((done) => {
      waiting = { is, done };
    });
  }

  const person: RecoveryPerson = {
    show(secret) {
      shown?.fill(0);
      shown = new Uint8Array(secret); // the platform wipes its own as soon as this returns
      return true;
    },
    // The platform zeroes what it is handed; with nothing typed it finds no secret and refuses.
    enter() {
      const key = typed ?? noBytes();
      typed = undefined;
      return key;
    },
  };

  return {
    person,
    /** Waits for the answer to the sheet of the key `person.show` took. */
    sheet: () => wait("sheet"),
    /** Waits for a typed key. */
    entry: () => {
      typed?.fill(0);
      typed = undefined;
      return wait("entry");
    },
    /** Ends what waits, if anything does. */
    end,
    /** Zeroes the keys held. */
    wipe,
    /** `pairing:recovery-key`: the sheet's own bytes, which the port copies as it posts them. */
    shownKey: (): Uint8Array | null => (waiting?.is === "sheet" && shown) || null,
    answerSheet(confirmed: boolean): void {
      if (waiting?.is === "sheet") end(confirmed ? "confirmed" : "declined");
    },
    answerKey(text: string | undefined): void {
      if (waiting?.is !== "entry") return;
      const read = text === undefined ? undefined : readRecoveryKey(text);
      if (read?.ok) typed = read.secret;
      end(read?.ok ? "confirmed" : "declined");
    },
  };
}
