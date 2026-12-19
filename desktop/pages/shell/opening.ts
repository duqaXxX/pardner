/**
 * The window's side of the opening of a result (W3b): it takes the opening the results store holds, shows the channel and, once the column draws it, carries the opening out
 * (`search/opening.ts`). A result of a thread opens the thread through the shell's own choice, which carries the request for the thread's list. The request to the list goes through the commit that holds the rows, as `useChannelReveal` does: the
 * list drops a row it does not draw, with no retry.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Reveal, RevealRequest } from "../shared/column/reveal.ts";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { realClock } from "./search/clock.ts";
import type { MainSearch } from "./search/main.ts";
import { createOpening, drawnRows } from "./search/opening.ts";
import type { Opening } from "./search/results.ts";
import { threadWay } from "./search/thread-place.ts";
import type { Shell } from "./state.ts";

const LISTEN = { capture: true, passive: true } as const;
/**
 * What gives an opening up: the reader's wheel, a key and a first press. Not `pointerdown`, which the list's own `REVEAL_INPUTS` have: the second press of a double click on a
 * result lands on the conversation the first one opened, and the run already listens. Its `pointerdown` has `detail` 0 as the first one's, its `mousedown` has 2 (measured in Electron).
 */
const WHEEL_AND_KEY = ["wheel", "keydown"] as const;
const FIRST_PRESS = "mousedown";

/** Tells `give` of the reader's wheel, key or press until the returned call: what waits for its row gives up on it. */
export function onReaderInput(give: () => void): () => void {
  const pressed = (event: MouseEvent) => {
    if (event.detail === 1) give();
  };
  for (const input of WHEEL_AND_KEY) addEventListener(input, give, LISTEN);
  addEventListener(FIRST_PRESS, pressed, LISTEN);
  return () => {
    for (const input of WHEEL_AND_KEY) removeEventListener(input, give, LISTEN);
    removeEventListener(FIRST_PRESS, pressed, LISTEN);
  };
}

export function useOpening({
  search,
  opening,
  reading,
  pages,
  reveal,
  thread,
  shown,
  onBoard,
  choose,
  setOnBoard,
}: {
  search: MainSearch;
  /** What the results store holds to be taken. */
  opening: Opening | undefined;
  reading: ReadingStore;
  pages: History | undefined;
  reveal: Reveal;
  /** The shell's choice of thread, which a result of a thread opens through. */
  thread: Shell["thread"];
  /** The channel the column shows, and whether the board stands in its place. */
  shown: Hex | undefined;
  onBoard: boolean;
  choose(channel: Hex): void;
  setOnBoard(on: boolean): void;
}): void {
  const { results } = search;
  /** The channel on the column, written with each commit and read by an opening that waits for pages. */
  const place = useRef<Hex>(undefined);
  const [started, setStarted] = useState<Opening>();
  const [wanted, setWanted] = useState<RevealRequest>();
  const controller = useMemo(
    () =>
      createOpening({
        loadChannel: async (channel, settled) =>
          pages ? pages.loadChannel(channel, settled) : false,
        rows: (channel) => {
          const held = reading.snapshot().reading.channels.get(channel);
          return held ? drawnRows(held) : [];
        },
        floor: (channel) => reading.snapshot().history.floors.get(channel),
        shown: () => place.current,
        isLatest: results.isLatest,
        isOpen: () => search.search.snapshot().isOpen,
        isListed: () => results.snapshot().isListed,
        onInput: onReaderInput,
        reveal: {
          to: setWanted,
          cancel: (request) => {
            setWanted((now) => (now === request ? undefined : now));
            reveal.cancel(request);
          },
        },
        thread: {
          load: async (channel, root) => (pages ? pages.loadThread(channel, root) : false),
          way: (held) =>
            threadWay(reading.snapshot().reading.channels.get(held.result.channel), held),
          open: (channel, root, request, place) => thread.choose({ channel, root }, request, place),
          cancel: thread.drop,
        },
        clock: realClock,
      }),
    [pages, reading, results, search.search, reveal, thread],
  );

  // The channel is shown first, and the opening runs when the column is on it: a change of the column from then on ends the opening.
  useEffect(() => {
    if (!opening) return;
    results.took(opening);
    setOnBoard(false);
    choose(opening.result.channel);
    setStarted(opening);
  }, [opening, results, choose, setOnBoard]);
  useLayoutEffect(() => {
    place.current = onBoard ? undefined : shown;
  }, [shown, onBoard]);
  useEffect(() => {
    if (!started) return;
    setStarted(undefined);
    if (!onBoard && shown === started.result.channel) void controller.run(started);
  }, [started, shown, onBoard, controller]);

  // A result opened meanwhile, the search closing and the column changing end the opening that runs.
  useEffect(() => results.subscribe(controller.refresh), [results, controller]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the opening is checked again when the column's subject changes
  useEffect(() => controller.refresh(), [controller, shown, onBoard]);
  useEffect(() => controller.end, [controller]);

  useLayoutEffect(() => {
    if (!wanted) return;
    reveal.to(wanted);
    setWanted(undefined);
  }, [wanted, reveal]);
}
