/**
 * A labelled text field with its hint (`Field` of `PairingScreens.swift`), focused when the form opens, with
 * the text it opens with selected, as an AppKit field that takes the focus.
 */
import { type InputHTMLAttributes, useEffect, useId, useRef } from "react";

export interface FieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id" | "type"> {
  title: string;
  hint: string;
}

export function Field({ title, hint, ...input }: FieldProps) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <div className="pd-field">
      <label htmlFor={id} className="pd-field-title">
        {title}
      </label>
      <input
        ref={field}
        id={id}
        type="text"
        className="pd-field-input"
        aria-describedby={`${id}-hint`}
        autoComplete="off"
        spellCheck={false}
        {...input}
      />
      <p id={`${id}-hint`} className="pd-field-hint">
        {hint}
      </p>
    </div>
  );
}
