/**
 * The alerts of every deletion (deletion design 3.8): the question with Cancel and Delete, where Escape
 * cancels, and the one that tells a deletion that was not taken. One shows at a time and the question goes first, so that no `Delete`
 * appears where an `OK` was clicked. The words are `ask.ts`'s and `deletions.ts`'s.
 */
import { useSyncExternalStore } from "react";
import type { Device } from "../../../host-interface.ts";
import { Dialog } from "../components/dialog.tsx";
import { askText, askTitle } from "./ask.ts";
import { type Deletions, failureText, failureTitle } from "./deletions.ts";

/** The alert the model has to show now, or nothing: a window mounts it once. */
export function DeletionAlerts({ deletions, device }: { deletions: Deletions; device?: Device }) {
  const { ask, failure } = useSyncExternalStore(deletions.subscribe, deletions.snapshot);
  // A key for each question and one for the failure: an alert closes before the next one opens, which takes the focus
  // as a dialog that just opened, so a question never inherits a focus left on the one it replaces.
  if (ask)
    return (
      <Dialog
        key={JSON.stringify(ask)}
        open
        role="alertdialog"
        destructive
        // Deletion design 3.8: neither button is the default, so that Return deletes nothing.
        returnNeverConfirms
        title={askTitle(ask)}
        confirmLabel="Delete"
        onConfirm={() => deletions.confirm(ask)}
        onCancel={deletions.cancel}
      >
        {askText(ask)}
      </Dialog>
    );
  if (failure)
    return (
      <Dialog
        key="failure"
        open
        role="alertdialog"
        title={failureTitle(failure)}
        confirmLabel="OK"
        cancelLabel={null}
        onConfirm={deletions.acknowledge}
        onCancel={deletions.acknowledge}
      >
        {failureText(failure, device)}
      </Dialog>
    );
  return null;
}
