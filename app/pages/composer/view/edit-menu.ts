/**
 * Edit > Undo and Redo for a composer's field, which keeps a history of its own (P10 design 4.9). The main process also moves the
 * page's native history, for the other fields. That history is one for the whole page: it would change another field's text with a
 * composer's field in front, and a composer's text with another field in front, so both steps are held back here.
 */
import type { HostApi } from "../../../host-interface.ts";

/** Follows the menu in a page that has composers. Call it once, from the page's entry. */
export function followEditMenu(host: Pick<HostApi, "onEdit">): void {
  const composer = () => {
    const front = document.activeElement;
    return front?.matches(".pd-field") ? front : undefined;
  };
  // On the document, before the field whose native step it is hears of it. A trusted event is the engine's own step.
  document.addEventListener(
    "beforeinput",
    (event) => {
      if (!event.isTrusted || !(event as InputEvent).inputType.startsWith("history")) return;
      const stepped = event.target instanceof Element && event.target.closest(".pd-field");
      if (composer() === undefined && !stepped) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  // The field makes these two its own undo and redo (`field/input.ts`).
  host.onEdit((to) => {
    const inputType = to === "undo" ? "historyUndo" : "historyRedo";
    composer()?.dispatchEvent(new InputEvent("beforeinput", { inputType, cancelable: true }));
  });
}
