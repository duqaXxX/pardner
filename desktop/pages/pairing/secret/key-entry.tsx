/**
 * The step a recovery is typed on (P9 design 4.3; the frozen app's `KeyEntry`): the field, the count, the line of a key that does not
 * read, `Cancel` (Escape) and `Use this key` (Return). The focus stays in the field when the person presses elsewhere. The main
 * process protects the window (4.4). As it goes, what was typed is wiped.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { RECOVERY_SYMBOL_COUNT } from "../../../recovery-text.ts";
import { Button } from "../../shared/components/button.tsx";
import { createEntry, type EntryHost } from "./entry-model.ts";
import { TypedKeyField } from "./typed-key-field.tsx";

export function KeyEntry({ host }: { host: EntryHost }) {
  const [entry] = useState(() => createEntry(host));
  const count = useSyncExternalStore(entry.typed.subscribe, entry.typed.count);
  const reads = entry.reads();
  useEffect(() => {
    // Escape from wherever the focus is, as a Mac's cancel button takes it.
    const decline = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      entry.cancel();
    };
    // A press that is not on the field moves no focus; a button still takes its click.
    const hold = (event: MouseEvent) => {
      if (!(event.target as Element).closest(".pd-typed-key")) event.preventDefault();
    };
    document.addEventListener("keydown", decline);
    document.addEventListener("mousedown", hold);
    return () => {
      document.removeEventListener("keydown", decline);
      document.removeEventListener("mousedown", hold);
      entry.close();
    };
  }, [entry]);
  return (
    <>
      <TypedKeyField typed={entry.typed} label="Type the recovery key" onReturn={entry.use} />
      <p className="pd-field-hint">{`${count} of ${RECOVERY_SYMBOL_COUNT} characters.`}</p>
      {count === RECOVERY_SYMBOL_COUNT && !reads && (
        <p className="pd-pairing-problem">
          This is not a recovery key: a character is wrong. Check each character against what you
          wrote.
        </p>
      )}
      <div className="pd-pairing-actions">
        <Button aria-label="Cancel typing the key" onClick={entry.cancel}>
          Cancel
        </Button>
        <Button
          kind="prominent"
          aria-label="Use this recovery key"
          disabled={!reads}
          onClick={entry.use}
        >
          Use this key
        </Button>
      </div>
    </>
  );
}
