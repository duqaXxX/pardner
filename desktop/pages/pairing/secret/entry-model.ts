/**
 * The recovery key typed to recover, apart from drawing (P9 design 4.3; the frozen app's `RecoveryEntryModel`): whether what is typed
 * reads, the one answer and the wipe. A key the link cannot read counts there as a decline, so only one that reads is sent, and the
 * string of it is made at that press alone. A step that is left answers nothing: the link has ended it.
 */
import type { HostApi } from "../../../host-interface.ts";
import { RECOVERY_SYMBOLS, readRecoverySymbols } from "../../../recovery-text.ts";
import { createTypedKey } from "./typed-key.ts";

export type EntryHost = Pick<HostApi, "keyAnswer">;

/** The step where a recovery key is typed: what it holds, and the answer it sends the link. */
export function createEntry(host: EntryHost) {
  const typed = createTypedKey();
  let answered = false;

  /** Whether the whole key is typed and its check symbol is right. */
  function reads(): boolean {
    const read = readRecoverySymbols(typed.values());
    if (read.ok) read.secret.fill(0);
    return read.ok;
  }

  function answer(argument: { key?: string }) {
    answered = true;
    // A request that failed answered nothing: the person may answer again.
    void host.keyAnswer(argument).catch(() => {
      answered = false;
    });
  }

  return {
    typed,
    reads,
    use() {
      if (answered || !reads()) return;
      answer({ key: Array.from(typed.values(), (v) => RECOVERY_SYMBOLS.charAt(v)).join("") });
    },
    /** `Cancel` and Escape: declined with no key. */
    cancel() {
      if (answered) return;
      answer({});
      typed.wipe();
    },
    /** The step is gone. */
    close: () => typed.wipe(),
  };
}
