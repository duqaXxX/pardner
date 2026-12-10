/**
 * The recovery key's sheet (P9 design 4.3; the frozen app's `RecoverySheetView`): the public part with `Copy` and `Print`, the
 * key drawn, and the key typed back, with `Confirm` only for a match. A dialog inside the main window, drawn while the phase is
 * `sheet`, closed by `Cancel`, Escape or `Confirm` alone. The main process protects the window (P9 design 4.4).
 */
import { type MouseEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { RECOVERY_SYMBOL_COUNT } from "../../../recovery-text.ts";
import { Button } from "../../shared/components/button.tsx";
import { Dialog } from "../../shared/components/dialog.tsx";
import { KEEP_KEYS } from "../model/recovery.ts";
import { KeyCanvas } from "./key-canvas.tsx";
import { createSheet, type SheetHost } from "./sheet-model.ts";
import { TypedKeyField } from "./typed-key-field.tsx";
import "./sheet.css";

const FIRST =
  "If every device of yours is lost, this key opens your history. Write it down and keep it away from your Macs.";
const AFTER_RECOVERY =
  "After this recovery is done, this key opens your history. Until then, keep every recovery key you have. Write it down and keep it away from your Macs.";

/**
 * A press anywhere on the sheet leaves the focus where it is, as on a Mac: the typing goes on after it. The typed field takes
 * the focus by its own press, and the public lines their drag, which selects them (`backToField` follows it).
 */
function keepFocus(event: MouseEvent) {
  if (!(event.target as Element).closest(".pd-typed-key, .pd-secret-record"))
    event.preventDefault();
}

/** As the wrong key's line appears: in the least window it is below the fold. */
const bringIntoView = (line: HTMLElement | null) => {
  line?.scrollIntoView({ block: "nearest" });
};

export function RecoverySheet({
  host,
  context,
  recovering,
}: {
  host: SheetHost;
  /** The three public lines: the person id, the relay's address and key. */
  context: string;
  /** The key is a recovery's new one. */
  recovering: boolean;
}) {
  const [sheet] = useState(() => createSheet(host));
  const { shown, answered, printing } = useSyncExternalStore(sheet.subscribe, sheet.get);
  const count = useSyncExternalStore(sheet.typed.subscribe, sheet.typed.count);
  const matches = shown && sheet.matches();
  const field = useRef<HTMLDivElement>(null);
  // The focus is set after the dialog's, which has opened by now and focused its first control. In a small window the body
  // scrolls to the field, with the key still in sight above it. As the sheet goes it answers nothing (the link has ended it)
  // and zeroes what it held.
  useEffect(() => {
    sheet.open();
    field.current?.focus();
    return () => sheet.close();
  }, [sheet]);
  /** After a press `keepFocus` let through: a drag over the public lines leaves the focus off the field. */
  const backToField = () => {
    if (!(document.activeElement instanceof HTMLButtonElement))
      field.current?.focus({ preventScroll: true });
  };
  return (
    // The presses of the whole sheet, its title and its padding too, which the shared dialog gives no other way to hear.
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the focus; no action is on it
    <div style={{ display: "contents" }} onMouseDown={keepFocus} onMouseUp={backToField}>
      <Dialog
        open
        title="Write down your recovery key"
        confirmLabel="Confirm"
        confirmName="Confirm the recovery key"
        cancelName="Cancel the setup"
        note={recovering ? KEEP_KEYS : undefined}
        confirmDisabled={!matches || answered}
        onConfirm={sheet.confirm}
        onCancel={sheet.cancel}
      >
        <div className="pd-secret">
          <p className="pd-secret-line">{recovering ? AFTER_RECOVERY : FIRST}</p>
          <h3>For your records (public, not secret)</h3>
          <p className="pd-secret-record">{context}</p>
          <div className="pd-secret-actions">
            <Button
              aria-label="Copy the person id, relay address and relay key"
              onClick={() => sheet.copy(context)}
            >
              Copy
            </Button>
            <Button
              aria-label="Print the person id, relay address and relay key"
              disabled={printing}
              onClick={() => sheet.print(flushSync)}
            >
              Print
            </Button>
          </div>
          <h3>Recovery key (secret: no copy, no print)</h3>
          <div className="pd-secret-card">{shown && !printing && <KeyCanvas sheet={sheet} />}</div>
          <p className="pd-secret-note">
            Write it down now, with no screen sharing or recording running. The key is drawn on
            screen only; it is never copied, saved or printed.
          </p>
          <h3>Type it back</h3>
          <TypedKeyField
            ref={field}
            typed={sheet.typed}
            label="Type the recovery key back"
            onReturn={sheet.confirm}
          />
          <p className="pd-secret-note">
            {`${count} of ${RECOVERY_SYMBOL_COUNT} characters. Case and dashes do not matter.`}
          </p>
          {shown && count === RECOVERY_SYMBOL_COUNT && !matches && (
            <p ref={bringIntoView} className="pd-secret-wrong">
              This does not match the key shown above. Check each character against what you wrote.
            </p>
          )}
        </div>
      </Dialog>
      {/* What a print shows, alone (`sheet.css`): the public lines, as the frozen app's `PublicPrint`. */}
      {printing &&
        createPortal(
          <p className="pd-secret-print" data-theme="light">
            {context}
          </p>,
          document.body,
        )}
    </div>
  );
}
