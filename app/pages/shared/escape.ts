/**
 * Whether the key is an Escape that what is shown may take: a dialog, an open list and a link's question take their own. `popovers`
 * names those that do: a `manual` one takes none by itself, so the frame counts the `auto` ones alone.
 */
export function takesEscape(event: KeyboardEvent, popovers = "[popover]"): boolean {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return false;
  return document.querySelector(`dialog[open], ${popovers}:popover-open`) === null;
}

/** Escape closes a window that shows a file. */
export function closesOnEscape(close: () => void): void {
  document.addEventListener("keydown", (event) => {
    if (takesEscape(event)) close();
  });
}
