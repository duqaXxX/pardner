/**
 * The full list of the message search (design 2.4): the centre column's messages and composer are replaced by cards, newest first, filling as the run goes (the store
 * tells per batch), under a line that says where the run stands. A click on a card hands the result to `results.open`. The list is its own scroller: the conversation's
 * follows its end, this one starts at its top. Every card is in the document, with `content-visibility: auto` keeping what is out of view from being laid out. Where the
 * list was scrolled to is written when it leaves, as the position of the card at its top, and read when it comes back (`← Results`).
 */
import { memo, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { REVEAL_INPUTS } from "../../shared/column/reveal.ts";
import { highlights } from "../../shared/match.ts";
import { dateTime, senderName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { marked } from "../bar/dropdown.tsx";
import { channelWords } from "../bar/names.ts";
import type { SearchResult, SearchStore } from "../search/model.ts";
import type { ResultsStore } from "../search/results.ts";
import {
  emptyWords,
  inThreadWords,
  placeWords,
  SEARCHING_OLDER,
  STOPPED,
  searchedWords,
  unreadableChannelsWords,
  unsearchedWords,
} from "../search/words.ts";
import "./results.css";
import { useReadingState } from "../../shared/reading/use-reading.ts";

export interface ResultsListProps {
  search: SearchStore;
  results: ResultsStore;
  reading: ReadingStore;
  /** The thread panel's list (design 2.6): the count says `in this thread`, with a line of it while the run goes. */
  inThread?: boolean;
}

interface CardProps {
  result: SearchResult;
  sender: string;
  place: string;
  query: string;
  onOpen(result: SearchResult): void;
}

/** One card: who, where and when above, the snippet with the match marked below. Memoised: a batch redraws the cards it adds. */
const Card = memo(function Card({ result, sender, place, query, onOpen }: CardProps) {
  return (
    <button
      type="button"
      className="pd-result pd-surface"
      data-position={result.position}
      onClick={() => onOpen(result)}
    >
      <span className="pd-result-meta">
        <span className="pd-result-sender">{sender}</span>
        <span className="pd-result-place">{place}</span>
        <span className="pd-result-time">{dateTime(result.time)}</span>
      </span>
      <span className="pd-result-snippet">
        {marked(result.snippet, highlights(result.snippet, query))}
      </span>
    </button>
  );
});

/** The position of the first card whose bottom is under the top of `list`. */
function topCard(list: HTMLElement): number | undefined {
  const { top } = list.getBoundingClientRect();
  for (const card of list.querySelectorAll<HTMLElement>("[data-position]"))
    if (card.getBoundingClientRect().bottom > top + 0.5) return Number(card.dataset.position);
  return undefined;
}

export function ResultsList({ search, results, reading, inThread = false }: ResultsListProps) {
  const run = useSyncExternalStore(search.subscribe, search.snapshot);
  const state = useReadingState(reading);
  const name = channelWords(state);
  const list = useRef<HTMLDivElement>(null);

  // The list comes back as it was: the card that was at its top goes to the top again; a card the run no longer holds leaves the list at its top. The cards out of view are
  // laid out later than this first reading (`content-visibility` stands them in at the height of a one-line card), so the card is held at the top while they are, until the
  // reader's own input (a run starts from it too).
  useLayoutEffect(() => {
    const element = list.current;
    const kept = results.listTop;
    if (element === null) return;
    let end: (() => void) | undefined;
    if (kept !== undefined) {
      const align = () => {
        const card = element.querySelector<HTMLElement>(`[data-position="${kept}"]`);
        // The first card stands under the status line: its place is the list's top, not the card's edge.
        if (card && card === element.querySelector(".pd-result")) element.scrollTop = 0;
        else if (card)
          element.scrollTop +=
            card.getBoundingClientRect().top - element.getBoundingClientRect().top;
      };
      align();
      // The button that brought the list back is gone with the header it stood in: the keyboard goes to the card the list was left at.
      element
        .querySelector<HTMLElement>(`[data-position="${kept}"]`)
        ?.focus({ preventScroll: true });
      const watch = new ResizeObserver(align);
      for (const card of element.querySelectorAll(".pd-result")) watch.observe(card);
      const stop = () => {
        watch.disconnect();
        for (const input of REVEAL_INPUTS) removeEventListener(input, stop, true);
      };
      for (const input of REVEAL_INPUTS) addEventListener(input, stop, true);
      end = stop;
    }
    return () => {
      end?.();
      results.listTop = topCard(element);
    };
  }, [results]);

  // A run that starts under the list (a filter, a refinement typed in the field) starts its list at the top; the list that comes back (`← Results`) starts no run.
  const seen = useRef(run.run);
  useLayoutEffect(() => {
    if (seen.current === run.run) return;
    seen.current = run.run;
    if (list.current) list.current.scrollTop = 0;
  }, [run.run]);

  const { state: at, results: found } = run;
  const settled = at === "done";
  return (
    <section className="pd-results" aria-label="Search results">
      <div className="pd-results-list scroll" ref={list}>
        <div className="pd-results-status">
          {/* The words are announced as they change; the bar is not, or each batch would be read out. */}
          <div role="status">
            {at === "stopped" ? (
              <p>{STOPPED}</p>
            ) : settled ? (
              <>
                <p>{inThread ? inThreadWords(found.length) : searchedWords(found.length)}</p>
                {run.unsearched > 0 && <p>{unsearchedWords(run.unsearched)}</p>}
                {run.unreadable > 0 && <p>{unreadableChannelsWords(run.unreadable)}</p>}
                {found.length === 0 && (
                  <p className="pd-results-empty">{emptyWords(run.query, run.scope, name)}</p>
                )}
              </>
            ) : (
              <>
                {inThread && <p>{inThreadWords(found.length)}</p>}
                <p>{SEARCHING_OLDER}</p>
              </>
            )}
          </div>
          {at !== "stopped" && !settled && (
            <div
              className="pd-results-bar"
              role="progressbar"
              aria-label={SEARCHING_OLDER}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(run.progress * 100)}
            >
              <i style={{ width: `${Math.round(run.progress * 100)}%` }} />
            </div>
          )}
        </div>
        {found.map((result) => (
          <Card
            key={result.position}
            result={result}
            sender={senderName(result.sender, state)}
            place={placeWords(result, name(result.channel))}
            query={run.query}
            onOpen={results.open}
          />
        ))}
      </div>
    </section>
  );
}
