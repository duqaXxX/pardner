/**
 * The keys the card decides for its field: Return sends, or picks from the open bot list,
 * or is the field's own newline; Tab and the right arrow take the bot's guess; Escape, Up and Down belong to the open list, and so does a
 * Space after a whole bot's name; Backspace at the
 * start takes the label away; Control-G opens the window. The field has decided what is a key of the card (`keyAsked`) and what it does
 * itself while an input method composes. Pure: the controller does the work.
 */
import type { FieldKey } from "../field/editor.ts";
import type { Controller } from "./controller.ts";

export interface KeyContext {
  controller: Controller;
  /** Return sends, as in the small composer; false is the window's field, where Return is a new line and Command-Return sends. */
  sends: boolean;
  /** Opens the place's window (Control-G); none where the field has nothing to open. */
  expand?: (() => void) | undefined;
  /** A file is being read: Return makes no send before it is held (and no line either). */
  busy(): boolean;
  /** The bot's guess at the next prompt, while there is one. */
  suggestion(): string | undefined;
}

/** Whether the card took `key`: the field then does nothing with it. */
export function decide(
  key: FieldKey,
  { controller, sends, expand, suggestion, busy }: KeyContext,
): boolean {
  const take = () => {
    const text = key.empty ? suggestion() : undefined;
    if (text === undefined) return false;
    controller.give(text);
    return true;
  };
  switch (key.key) {
    case "Enter":
      if (key.shift) return false;
      // Command-Return is the window's send; in the small composer it is no key (the field keeps it from making a line). The open bot
      // list is the card's before the send in both: it picks, and a send meanwhile would be of the `@` that opens it.
      if (key.meta && sends) return false;
      if (controller.listKey({ key: "Enter" })) return true;
      if (key.meta) return press(controller, key, busy);
      return sends ? press(controller, key, busy) : false;
    case "Tab":
      return !key.shift && (controller.listKey({ key: "Tab" }) || take());
    case "ArrowRight":
      return take();
    case "Escape":
    case "ArrowUp":
    case "ArrowDown":
      return controller.listKey({ key: key.key, shift: key.shift });
    case "Backspace":
      return controller.backspaceAtStart();
    case " ":
      return controller.listKey({ key: " " });
    case "g":
      if (!expand) return false;
      expand();
      return true;
  }
}

/** One press of Send; a held key repeats and sends nothing (the controller's gate). */
function press(controller: Controller, key: FieldKey, busy: () => boolean): boolean {
  if (!busy()) void controller.send({ repeat: key.repeat });
  return true;
}
