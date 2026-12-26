/**
 * The state of the main window's right column: the open thread, the panels its channel offers, what the column shows, and what follows
 * from them (the thread's history, the results list left, the thread's search and the scopes the search offers). `right-column.tsx` draws the column.
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { SideSlots } from "../panels/column/column.tsx";
import {
  closesOnChange,
  drawnSide,
  drawsThread,
  githubOffered,
  type Offered,
  type OpenPanel,
  type Side,
  sideOptions,
} from "../panels/column/side.ts";
import { placeKey } from "../requests/board/read-marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { createOpenSent } from "./open-sent.ts";
import type { MainSearch } from "./search/main.ts";
import { placeOf, sameScope } from "./search/scope.ts";
import type { ThreadSearchSnapshot } from "./search/thread-search.ts";
import { type LinkState, openThread, type Shell, type ThreadChoice } from "./state.ts";

/** What the column is on and what it shows. `app.tsx` calls this where its effects stand among the window's. */
export function useColumn({
  shell: { reading, pages, thread },
  search,
  threadSearch,
  link,
  githubPanel,
  slots,
  openSent,
  paired,
  onBoard,
  shown,
  held,
  at,
  panel,
  covered,
  agentShown,
}: {
  shell: Shell;
  search: MainSearch;
  threadSearch: ThreadSearchSnapshot;
  link: LinkState;
  githubPanel: boolean;
  slots: SideSlots | undefined;
  openSent: ReturnType<typeof createOpenSent>;
  paired: boolean;
  onBoard: boolean;
  /** The channel on screen. */
  shown: Hex | undefined;
  /** The thread the person chose. */
  held: ThreadChoice | undefined;
  /** The channel the column is on: the shown one, or on the board the chosen thread's own. */
  at: Hex | undefined;
  /** The Files or GitHub panel the person asked for. */
  panel: OpenPanel | undefined;
  /** A card is over the window. */
  covered: boolean;
  /** The column's thread gives its place to an agent. */
  agentShown: boolean;
}) {
  const { results, field } = search;
  // The key alone is read here: a streamed part renders the conversation, not the whole window.
  const open = useSyncExternalStore(reading.subscribe, () =>
    openThread(reading.snapshot().reading, held, at),
  );
  useEffect(() => {
    if (!paired) return;
    pages?.open(at === undefined || open === undefined ? undefined : { channel: at, thread: open });
  }, [pages, paired, at, open]);

  // The centre column shows something else (a channel of the sidebar, the board, the window opened again on a channel or a thread, which may be the one under the
  // list): the list waits behind `← Results`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect runs when the column's subject changes
  useEffect(() => results.leaveList(), [results, shown, onBoard, link.target]);

  const offersGithub = useSyncExternalStore(
    reading.subscribe,
    () =>
      (slots === undefined || slots.github !== undefined) &&
      githubOffered(reading.snapshot().reading, githubPanel, at, open),
  );
  const offered: Offered = {
    files: (slots === undefined || slots.files !== undefined) && at !== undefined,
    github: offersGithub,
  };
  // A panel asked in another channel is gone at once, so that nothing is drawn or asked of the new one; the store follows.
  const left =
    panel !== undefined && at !== undefined && closesOnChange(panel.channel, at, held?.channel);
  useLayoutEffect(() => {
    if (panel === undefined || at === undefined || panel.channel === at) return;
    // The panel alone: the open thread goes with the person's choice (`follow`), never with the channel on
    // screen, which falls back to another one while the chosen one is missing from the list.
    thread.show(left ? undefined : { is: panel.is, channel: at });
  }, [thread, panel, at, left]);
  const column = left ? undefined : drawnSide(panel?.is ?? "thread", open !== undefined, offered);
  useEffect(() => openSent.panel(column !== undefined && column !== "thread"), [openSent, column]);
  /** The scope of the open thread's own search. */
  const threadScope =
    at === undefined || open === undefined
      ? undefined
      : placeOf(undefined, { channel: at, root: open })[0];
  // Files and GitHub cover the thread: a thread nobody sees is no scope to search.
  const inColumn =
    column === "thread" && at !== undefined && open !== undefined
      ? { channel: at, root: open }
      : undefined;
  // The row of the thread's search is drawn for the thread it was opened for: a panel mounted for another one, before the effect below ends the search, takes no keyboard from the page.
  const ownScope = inColumn && threadScope;
  const rowDrawn =
    threadSearch.isOpen &&
    ownScope !== undefined &&
    threadSearch.scope !== undefined &&
    sameScope(threadSearch.scope, ownScope);
  // The scopes the dropdown offers beside everywhere: the channel the window shows (none on the board) and the thread open in its column.
  const placeChannel = onBoard ? undefined : shown;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `inColumn` is made of `at`, `open` and the column
  useEffect(
    () => field.setPlace(placeOf(placeChannel, inColumn)),
    [field, placeChannel, at, open, column],
  );
  // The thread's own search ends with its thread (another one opens, the column closes) and under Files or GitHub (design 8, U5); the window's end is the store's own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the thread on the column changes
  useEffect(() => () => search.thread.close(), [search, at, open]);
  useEffect(() => {
    if (column !== "thread") search.thread.close();
  }, [search, column]);

  const show = (side: Side) =>
    thread.show(side === "thread" || at === undefined ? undefined : { is: side, channel: at });
  const options = sideOptions(open !== undefined, offered);
  const columnShown = drawsThread(column, covered);
  const onScreen = columnShown && !agentShown;
  const placed = at === undefined || open === undefined ? undefined : placeKey(at, open);
  return {
    open,
    threadScope,
    offered,
    column,
    show,
    options,
    rowDrawn,
    columnShown,
    inColumn,
    onScreen,
    placed,
  };
}
