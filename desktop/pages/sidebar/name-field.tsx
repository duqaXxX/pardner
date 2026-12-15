/**
 * The name field of New Section… and Rename…: Return sends, and so does a press anywhere else, left or
 * right, before it reaches what it landed on; Esc closes with no act; the field stays until its act is made, and under it the sentence of
 * a refusal. When it sends or closes is `model/menus.ts`'s to say. A focus lost with the window commits nothing, and neither does the
 * Return of a composition or a held one. While the device is not current the field is off, read only so that it keeps the focus and Esc.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ActQueue, End } from "./model/acts.ts";
import { fieldLoss, fieldReaction, type SectionEdit } from "./model/menus.ts";

/**
 * Resolves once the press under way has done its work: its release, or for a right press its `contextmenu`, which a native menu may
 * leave without one. What the field then does (close, show or clear a refusal, change the sidebar's line) waits for it: at once, it
 * would move the row under the pointer away, and the press would choose nothing, or another row.
 */
const pressOver = (): Promise<void> =>
  new Promise((resolve) => {
    const heard = new AbortController();
    const over = () => {
      heard.abort();
      setTimeout(resolve); // after what the event makes: a click, the row's menu
    };
    for (const type of ["pointerup", "pointercancel", "contextmenu"])
      addEventListener(type, over, { capture: true, signal: heard.signal });
  });

/** The field of one `edit`, from its opening until `onDone`. */
export function NameField({
  edit,
  start,
  current,
  queue,
  live,
  onDone,
}: {
  edit: SectionEdit;
  /** The name the section has now, empty for a new section: a field nothing was typed in shows it as it changes. */
  start: string;
  /** The sections are read: nothing is sent otherwise. */
  current: boolean;
  queue: ActQueue;
  /** Whether `edit` is still the sidebar's open edit and still shown. */
  live(): boolean;
  /** The field is done; `byKey` when Return or Esc ended it, which then gets the focus back. */
  onDone(byKey: boolean): void;
}) {
  const [refusal, setRefusal] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  // Read and written within one event, where a render is too late: a press commits, then the focus it takes asks again.
  const state = useRef({ sent: false, cancelled: false, byKey: false, typed: false });
  const press = useRef(Promise.resolve());

  const close = () => void press.current.then(() => onDone(state.current.byKey));

  const ended = (end: End) =>
    void press.current.then(() => {
      const reaction = fieldReaction(end, { live: live(), cancelled: state.current.cancelled });
      if (reaction.is === "close") onDone(state.current.byKey);
      else if (reaction.is === "sidebar") queue.show(reaction.sentence);
      else if (reaction.is === "stay") {
        state.current.sent = false;
        setRefusal(reaction.sentence);
      }
    });

  const send = () => {
    if (!current || state.current.sent) return;
    // A rename nothing was typed in changes nothing, and the name it opened with may be one another device has changed since.
    if (edit.is === "rename" && !state.current.typed) return close();
    state.current.sent = true;
    void press.current.then(() => setRefusal(undefined));
    const name = input.current?.value ?? "";
    queue.make(
      edit.is === "new"
        ? { is: "new", name, ...(edit.channel !== undefined && { channel: edit.channel }) }
        : { is: "rename", section: edit.section, name },
      ended,
    );
  };

  const lost = () => {
    state.current.byKey = false;
    const what = fieldLoss({
      text: input.current?.value ?? "",
      start,
      typed: state.current.typed,
      sent: state.current.sent,
      cancelled: state.current.cancelled,
      current,
      live: live(),
    });
    if (what === "send") send();
    else if (what === "close") close();
  };

  const latest = useRef(lost);
  useLayoutEffect(() => {
    latest.current = lost;
  });

  useEffect(() => {
    queue.clearProblem();
    input.current?.focus();
    input.current?.select();
    // In the capture phase, so that the name is sent before the pressed control acts. A press takes no focus from a field by itself
    // everywhere (an empty drag region gives the page no event at all).
    const pressed = (event: PointerEvent) => {
      if (event.target === input.current || document.activeElement !== input.current) return;
      press.current = pressOver();
      queue.holdLine(press.current);
      latest.current();
    };
    document.addEventListener("pointerdown", pressed, true);
    return () => document.removeEventListener("pointerdown", pressed, true);
  }, [queue]);

  // A field nothing was typed in shows the section's name as it is now, selected as it opened.
  useLayoutEffect(() => {
    const field = input.current;
    if (!field || state.current.typed || field.value === start) return;
    field.value = start;
    if (document.activeElement === field) field.select();
  }, [start]);

  // A field that was off takes the focus back, unless the person gave it to something else meanwhile.
  useEffect(() => {
    if (current && document.activeElement === document.body) input.current?.focus();
  }, [current]);

  return (
    <div className="pd-side-field">
      <input
        ref={input}
        type="text"
        aria-label="Section name"
        placeholder="Section name"
        defaultValue={start}
        onChange={() => {
          state.current.typed = true;
        }}
        readOnly={!current}
        aria-disabled={!current || undefined}
        onBlur={() => document.hasFocus() && lost()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation(); // Esc is the field's own: nothing around it closes
          // A held Return answers nothing: the one that chose the field's menu entry would send it as it opens.
          if (event.key === "Enter" && event.repeat) return;
          state.current.byKey = true;
          if (event.key === "Enter") return send();
          state.current.cancelled = true;
          onDone(true);
        }}
      />
      {refusal !== undefined && <p>{refusal}</p>}
    </div>
  );
}
