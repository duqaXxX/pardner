/** What the reader does to a list that is sent to a row, or holds one: their wheel, press or key gives it up. */

/** The reader's input, which ends a reveal. Never a `scroll`, which a reveal makes itself. */
const REVEAL_INPUTS = ["wheel", "pointerdown", "keydown"] as const;

const LISTEN = { capture: true, passive: true } as const;

/** Tells `give` of `REVEAL_INPUTS` until the returned call. */
export function onRevealInput(give: () => void): () => void {
  for (const input of REVEAL_INPUTS) addEventListener(input, give, LISTEN);
  return () => {
    for (const input of REVEAL_INPUTS) removeEventListener(input, give, LISTEN);
  };
}

/**
 * What gives the opening of a search's result up: the reader's wheel, a key, a first press and a menu. Not `pointerdown`, which `REVEAL_INPUTS` have: the second press of a double click on a
 * result lands on the list the first one opened, which already listens. Its `pointerdown` has `detail` 0 as the first one's, its `mousedown` and its `click` have 2 (measured in Electron). The
 * `click` and the menu stand in for the `mousedown` of a press whose `pointerdown` was cancelled, which does not come (Pointer Events 3): a request card's buttons cancel theirs.
 */
const AT_ONCE = ["wheel", "keydown", "contextmenu"] as const;
const FIRST_PRESS = ["mousedown", "click"] as const;

/** Tells `give` of the reader's wheel, key, press or menu until the returned call: what an opening waits for, or holds, is given up on it. */
export function onReaderInput(give: () => void): () => void {
  const pressed = (event: MouseEvent) => {
    if (event.detail === 1) give();
  };
  for (const input of AT_ONCE) addEventListener(input, give, LISTEN);
  for (const input of FIRST_PRESS) addEventListener(input, pressed, LISTEN);
  return () => {
    for (const input of AT_ONCE) removeEventListener(input, give, LISTEN);
    for (const input of FIRST_PRESS) removeEventListener(input, pressed, LISTEN);
  };
}
