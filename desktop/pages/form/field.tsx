/**
 * A labelled text field with its hint (`Field` of `PairingScreens.swift`), or the line of the rule it breaks
 * in the hint's place. It is focused when the form opens, with the text it opens with selected, as an AppKit
 * field that takes the focus.
 */
import { type InputHTMLAttributes, useEffect, useId, useRef } from "react";

export interface FieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id" | "type"> {
  title: string;
  hint: string;
  error?: string | undefined;
  /** Whether it takes the focus as it appears: a form's first field. */
  opens?: boolean;
}

export function Field({ title, hint, error, opens = true, ...input }: FieldProps) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const first = useRef(opens);
  useEffect(() => {
    if (!first.current) return;
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <div className="pd-field-block">
      <label htmlFor={id} className="pd-field-title">
        {title}
      </label>
      <input
        ref={field}
        id={id}
        type="text"
        className="pd-field-input"
        aria-describedby={`${id}-hint`}
        aria-invalid={error === undefined ? undefined : true}
        autoComplete="off"
        spellCheck={false}
        {...input}
      />
      <p id={`${id}-hint`} className={error === undefined ? "pd-field-hint" : "pd-field-error"}>
        {error ?? hint}
      </p>
    </div>
  );
}
