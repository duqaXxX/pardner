/**
 * The whole title of a row of the menu bar panel, in a popover over the title, for a row that cuts it. It opens when the pointer has been on
 * the row for a moment and the title shows an ellipsis, and says nothing else: the place and the step are in the row. It is read only
 * (`peek.css`: no pointer), so a press goes through to what is under it.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./peek.css";

/** How long the pointer stays on a row before its popover opens. */
const PEEK_DELAY = 400;

/** The leaf of the title that carries its ellipsis, not the line around it, which is never wider than its room. */
const CUT = ".pd-board-title bdi";

/** Whether the row cuts a word of its title, with a pixel of room for the rounding of a width. */
const isCut = (row: Element): boolean =>
  [...row.querySelectorAll<HTMLElement>(CUT)].some(
    (leaf) => leaf.scrollWidth > leaf.clientWidth + 1,
  );

/** The close of the row whose popover is open or about to open: the next row to be entered closes it. */
let closeOther: (() => void) | undefined;

/**
 * The title the popover of `row` shows while it is open. `read` gives it, asked once when the popover opens; `blocked` stops it (the
 * row's own request card is open, which says the same and more).
 */
export function usePeek(
  row: RefObject<HTMLElement | null>,
  enabled: boolean,
  blocked: boolean,
  read: () => string,
): string | undefined {
  const [peek, setPeek] = useState<string>();
  // The listeners are made once and read what the row is now.
  const latest = useRef({ blocked, read });
  latest.current = { blocked, read };
  useEffect(() => {
    const element = row.current;
    if (!enabled || element === null) return;
    let timer: number | undefined;
    const close = () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", close);
      if (closeOther === close) closeOther = undefined;
      setPeek(undefined);
    };
    const enter = () => {
      closeOther?.();
      closeOther = close;
      window.addEventListener("blur", close);
      timer = window.setTimeout(() => {
        if (latest.current.blocked || !isCut(element)) return;
        setPeek(latest.current.read());
      }, PEEK_DELAY);
    };
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", close);
    // In the capture phase: a press that opens the thread or answers a card ends the glance before it.
    element.addEventListener("pointerdown", close, true);
    return () => {
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", close);
      element.removeEventListener("pointerdown", close, true);
      close();
    };
  }, [row, enabled]);
  // A card opened with the keyboard while the popover shows.
  useEffect(() => {
    if (blocked) setPeek(undefined);
  }, [blocked]);
  return peek;
}

/** The popover itself, in the row whose title it stands over (`peek.css`). */
export function Peeked({ title }: { title: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current as HTMLDivElement;
    element.showPopover();
    return () => {
      if (element.matches(":popover-open")) element.hidePopover();
    };
  }, []);
  return (
    // The row's own title is in the page for a screen reader: this repeats it.
    <div ref={box} popover="manual" className="pd-peek" aria-hidden="true">
      <p className="pd-peek-title">{title}</p>
    </div>
  );
}
