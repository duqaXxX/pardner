/**
 * The field of a channel's name: what is typed or pasted becomes what the rule makes of it, with a line for
 * what it left out, and a warning when another of the person's channels has the name (the relay cannot tell:
 * names are encrypted).
 */
import { useState } from "react";
import { Field } from "./field.tsx";
import { normalise } from "./name-rule.ts";
import { useChannelNames } from "./source.ts";

export function ChannelName(props: {
  title: string;
  label: string;
  hint: string;
  value: string;
  /** The channel being renamed, whose own name is no duplicate. */
  own?: string;
  onChange(value: string): void;
}) {
  const { title, label, hint, value, own, onChange } = props;
  const [note, setNote] = useState<string>();
  const names = useChannelNames();
  const taken = value !== "" && [...names].some(([id, name]) => id !== own && name === value);

  function rewrite(input: HTMLInputElement) {
    const typed = input.value;
    const made = normalise(typed);
    if (made.text !== typed) {
      // Written here, not by the next render, so that the caret stays after what was typed before it.
      const caret = normalise(typed.slice(0, input.selectionStart ?? typed.length)).text.length;
      input.value = made.text;
      input.setSelectionRange(caret, caret);
    }
    setNote(made.note);
    onChange(made.text);
  }

  return (
    <>
      <Field
        title={title}
        hint={hint}
        aria-label={label}
        value={value}
        onChange={(event) => {
          // A rewrite would end a composition (an accent's dead key, an input method): it waits for its end.
          if ((event.nativeEvent as InputEvent).isComposing) onChange(event.target.value);
          else rewrite(event.target);
        }}
        onCompositionEnd={(event) => rewrite(event.currentTarget)}
      />
      {(note !== undefined || taken) && (
        <div className="pd-name-lines">
          {note !== undefined && <p className="pd-name-note">{note}</p>}
          {taken && (
            <p className="pd-name-warning">Another of your channels is already called {value}.</p>
          )}
        </div>
      )}
    </>
  );
}
