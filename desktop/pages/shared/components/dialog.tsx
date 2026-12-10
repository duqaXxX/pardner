import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { Button } from "./button.tsx";
import "./dialog.css";

export interface DialogProps {
  open: boolean;
  /** A node, so that a name inside it can be isolated from the sentence's direction. */
  title: ReactNode;
  /** The message, or a form: its first control takes the focus when the dialog opens. */
  children: ReactNode;
  confirmLabel: string;
  /** `null`: no Cancel button, for an alert that only says something; Escape still calls `onCancel`. */
  cancelLabel?: string | null;
  /** What the buttons are called where their text says too little. */
  confirmName?: string;
  cancelName?: string;
  /** A line beside the buttons, which stays in sight while a long body scrolls. */
  note?: ReactNode;
  /** The deletion tone: the default action is drawn in the deletion colour, the focus starts on Cancel and Enter on the dialog itself does nothing. */
  destructive?: boolean;
  /** Enter does not press the action even when it has the focus, for what cannot be undone: a click and Space do. */
  returnNeverConfirms?: boolean;
  /** `alertdialog` for a question that must be answered (Delete or Cancel), `dialog` for a form. */
  role?: "dialog" | "alertdialog";
  confirmDisabled?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** The kinds of `input` that hold text: what `base.css` gives the text cursor. */
const TEXT_INPUTS = new Set(["text", "search", "email", "url", "tel", "password", "number"]);
const CONTROLS = ".pd-dialog-body :is(input, textarea, select, button, a[href], [tabindex])";

/**
 * A modal dialog (NameSheet, the deletion alerts) on the platform's `<dialog>`: the page behind it is
 * inert and the focus stays inside it, Escape cancels, Enter in a text field, or on a dialog that deletes
 * nothing, runs the default action, and the opener gets the focus back when it closes. The owner keeps
 * `open` and answers both callbacks.
 */
export function Dialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  confirmName,
  cancelName,
  note,
  destructive = false,
  returnNeverConfirms = false,
  role = "dialog",
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: DialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (el === null) return;
    if (!open && el.open) el.close(); // gives the focus back to what had it before
    if (open && !el.open) {
      el.showModal();
      // The first control of a form has it already; a plain question starts on its default action.
      if (!destructive && el.querySelector(CONTROLS) === null) confirm.current?.focus();
    }
  }, [open, destructive]);
  // Unmounted while open: the page behind must not stay inert, and the opener gets the focus back. A
  // layout effect's cleanup runs while the element is still in the page; a passive one runs after it
  // was removed, when `close()` no longer restores the focus.
  useLayoutEffect(() => {
    const el = dialog.current;
    return () => el?.close();
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    // A held key repeats its keydown, and the platform clicks the focused button for it: a question that a held key
    // opened would be answered by the same key. A text field keeps its repeats (they are typing).
    if (
      event.repeat &&
      (event.key === "Enter" || event.key === " ") &&
      event.target instanceof HTMLButtonElement
    )
      return event.preventDefault();
    // The platform clicks a focused button for Enter, so an action that refuses Return refuses the key here.
    if (returnNeverConfirms && event.key === "Enter" && event.target === confirm.current)
      return event.preventDefault();
    // Only a text field and the dialog itself take Enter as the default action: a button takes it
    // itself, a text area keeps it for a new line, and a link, a select or a checkbox has its own use
    // of it. A composition ends with it. A destructive dialog never takes it on itself, where a click on
    // its words puts the focus: nothing is deleted by a Return that is on no button.
    const target = event.target;
    const decides =
      (target === event.currentTarget && !destructive) ||
      (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type));
    if (event.key !== "Enter" || !decides || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!confirmDisabled) onConfirm();
  }

  return (
    <dialog
      ref={dialog}
      role={role}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      className={`pd-dialog${destructive ? " pd-dialog-destructive" : ""}`}
      // Escape: the dialog stays until its owner closes it.
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      // A second Escape before the page has the focus again, or any other close the platform makes: the
      // element is closed while `open` is still true, and the owner decides what that means.
      onClose={(event) => {
        if (open && !event.currentTarget.open) onCancel();
      }}
      onKeyDown={onKeyDown}
    >
      {open && (
        <>
          <h2 id={`${id}-title`} className="pd-dialog-title">
            {title}
          </h2>
          <div id={`${id}-body`} className="pd-dialog-body scroll">
            {children}
          </div>
          <div className="pd-dialog-actions">
            {note !== undefined && <p className="pd-dialog-note">{note}</p>}
            {cancelLabel !== null && (
              <Button aria-label={cancelName} onClick={onCancel}>
                {cancelLabel}
              </Button>
            )}
            <Button
              ref={confirm}
              kind="prominent"
              aria-label={confirmName}
              disabled={confirmDisabled}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
