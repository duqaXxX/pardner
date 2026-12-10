/**
 * What the cards over the main window share, the file viewer's and GitHub's (`GithubOverlay` and `ViewerArrows` of the Swift app): Esc
 * closes, Left and Right move, and two round buttons at the middle of the edges, each drawn only where there is a neighbour.
 */
import { useEffect, useRef } from "react";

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
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector("dialog[open], [popover]:popover-open") !== null) return;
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
  d,
  move,
}: {
  side: "left" | "right";
  label: string;
  d: string;
  move: () => void;
}) => (
  <button
    type="button"
    className="pd-viewer-arrow"
    data-side={side}
    aria-label={label}
    title={label}
    onClick={move}
  >
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  </button>
);

/** `Previous <noun>` and `Next <noun>`, in a card styled by `viewer.css`. */
export const CardArrows = ({
  noun,
  previous,
  next,
}: {
  noun: "file" | "commit" | "issue" | "pull request";
  previous: Move;
  next: Move;
}) => (
  <>
    {previous && <Arrow side="left" label={`Previous ${noun}`} d="M10 3 5 8l5 5" move={previous} />}
    {next && <Arrow side="right" label={`Next ${noun}`} d="m6 3 5 5-5 5" move={next} />}
  </>
);
