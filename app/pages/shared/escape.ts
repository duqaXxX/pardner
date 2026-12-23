/** Whether the key is an Escape that what is shown may take: a dialog, an open list and a link's question take their own. */
export function takesEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return false;
  return document.querySelector("dialog[open], [popover]:popover-open") === null;
}

/** Escape closes a window that shows a file. */
export function closesOnEscape(close: () => void): void {
  document.addEventListener("keydown", (event) => {
    if (takesEscape(event)) close();
  });
}
