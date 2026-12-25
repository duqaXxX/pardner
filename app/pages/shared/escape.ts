/**
 * Whether what is shown may take the key: a dialog, an open list and a link's question take their own, and so does a composition.
 * `popovers` names those that do: a `manual` one takes none by itself, so the frame counts the `auto` and `hint` ones alone.
 */
export function takesKey(event: KeyboardEvent, popovers = "[popover]"): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  return document.querySelector(`dialog[open], ${popovers}:popover-open`) === null;
}

/** Whether the key is an Escape that what is shown may take (`takesKey`). */
export function takesEscape(event: KeyboardEvent, popovers?: string): boolean {
  return event.key === "Escape" && takesKey(event, popovers);
}

/** Escape closes a small window (a file, a reply, a table), unless something shown in it takes the key. */
export function closesOnEscape(close: () => void): void {
  document.addEventListener("keydown", (event) => {
    if (takesEscape(event)) close();
  });
}
