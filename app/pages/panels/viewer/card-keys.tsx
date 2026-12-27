/**
 * What the cards over the main window share, the file viewer's and GitHub's: Esc
 * closes, Left and Right move, and two round buttons at the middle of the edges, each drawn only where there is a neighbour.
 */
import { useEffect, useRef } from "react";
import { takesKey } from "../../shared/escape.ts";
import { ArrowLeft, ArrowRight } from "../../shared/icons.tsx";

/** The move to the neighbour, none past an end. */
type Move = (() => void) | undefined;

/**
 * The card's keys while it is drawn. A field, a card, a list and a tooltip take their own keys first; a dialog and an open list are the
 * platform's.
 */
export function useCardKeys(close: () => void, neighbour: (step: -1 | 1) => Move): void {
  const latest = useRef({ close, neighbour });
  latest.current = { close, neighbour };
  useEffect(() => {
    const keyed = (event: KeyboardEvent) => {
      if (!takesKey(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        latest.current.close();
        return;
      }
      const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      if (step === 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      if ((event.target as Element).closest?.("input, textarea, select, [contenteditable]")) return;
      const move = latest.current.neighbour(step);
      if (!move) return;
      event.preventDefault();
      move();
    };
    window.addEventListener("keydown", keyed);
    return () => window.removeEventListener("keydown", keyed);
  }, []);
}

const Arrow = ({
  side,
  label,
  move,
}: {
  side: "left" | "right";
  label: string;
  move: () => void;
}) => {
  const Mark = side === "left" ? ArrowLeft : ArrowRight;
  return (
    <button
      type="button"
      className="pd-viewer-arrow"
      data-side={side}
      aria-label={label}
      title={label}
      onClick={move}
    >
      <Mark size={14} stroke={2} />
    </button>
  );
};

/** `Previous <noun>` and `Next <noun>`, in a card styled by `viewer.css`. */
export const CardArrows = ({
  noun,
  previous,
  next,
}: {
  /** `file`, `commit`, `issue` or a code host's word for a change request. */
  noun: string;
  previous: Move;
  next: Move;
}) => (
  <>
    {previous && <Arrow side="left" label={`Previous ${noun}`} move={previous} />}
    {next && <Arrow side="right" label={`Next ${noun}`} move={next} />}
  </>
);
