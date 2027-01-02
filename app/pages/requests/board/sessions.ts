/**
 * What the desktop's sessions board and the iPhone's list of sessions read of their stores: the board, what stands beside its rows, the
 * headings of each group's channels with their folds, the fold of `Done` with its asking from the history, and a row's time. Each screen
 * draws its own.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNow } from "../../shared/now.ts";
import type { BotsPresence } from "../../shared/presence.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import { DONE_ROWS, type History } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName, senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isComing, isFilling, type ReadingStore } from "../../shared/reading/store.ts";
import { unreadChannelsLine } from "../../shared/sentences.ts";
import type { StateSources } from "../../shared/state/control.tsx";
import { useBoardBlank } from "./blank.tsx";
import { type Board, buildBoard, byChannel, headingLooks, rowLooks } from "./board.ts";
import type { Fold, Folds } from "./folds.ts";
import type { ReadMarks } from "./read-marks.ts";
import { type Group, isAtRest, isPill, type Row, timeWords } from "./rows.ts";

/** The stores a list of sessions is read from. */
export interface BoardSources {
  readonly reading: ReadingStore;
  /** The link's messages on their way: a state picked here stands before it is read back. */
  readonly link: StateSources["link"];
  readonly marks: ReadMarks;
  /** The channels this device's owner folded or opened. */
  readonly folds: Folds;
}

// The fold of a channel (issue 620). The headings of a session at rest fold; `Waiting for you` and `Running` never do, so that a
// session that needs the owner or works is never hidden, and `Done` folds as a whole.
const folding = (group: Group): boolean => isAtRest(group) && group !== "done";

/** `Active` is shut until the owner opens it there; `To verify` and `To publish` are open until the owner folds them. */
const isShut = (group: Group, fold: Fold | undefined): boolean =>
  group === "active" ? !fold?.openInActive : fold?.folded === true;

/**
 * `fold` after a press on the channel's heading in `group`. A press in `Active` opens or shuts it there alone; one in the other two folds
 * or opens it, and folding shuts `Active` too.
 */
function pressed(group: Group, fold: Fold = {}): Fold {
  const { folded, openInActive } = fold;
  if (group === "active")
    return { ...(folded && { folded }), ...(!openInActive && { openInActive: true }) };
  return folded ? { ...(openInActive && { openInActive }) } : { folded: true };
}

/** A row that stays in sight under a folded heading: an unread reply, a mark of its own, or the thread open beside the list. */
const stays = (row: Row, open: string | undefined): boolean =>
  row.unread || isPill(row.chip) || row.place === open;

/** A channel's sessions in one group, under their heading. */
export interface Section {
  readonly channel: Hex;
  /** `group/channel`: what the keyboard names the heading by. */
  readonly key: string;
  /** `#channel`. */
  readonly name: string;
  /** The sections the channel sits in, none while every session of the board shares them. */
  readonly path: readonly string[];
  /** The channel's bot; none where its sessions are of several. */
  readonly bot?: string;
  /** The bot a row of these says beside its time: its own where the heading names none. */
  readonly botOf: (row: Row) => string | undefined;
  /** The group's sessions of the channel, those under a fold included; none in `Done`, whose older ones are not read. */
  readonly count?: number;
  /** Absent where the heading never folds. */
  readonly fold?: {
    readonly shut: boolean;
    /** The row of the newest session, whose time a shut heading says. */
    readonly newest: Row;
    toggle(): void;
  };
  /** The rows drawn: all, or under a shut heading those that stay in sight. */
  readonly rows: readonly Row[];
}

/** The board of the listed channels, built again when what it reads changes. `drawn`: the place on screen, which is read. */
export function useBoard(
  { reading: store, link, marks }: BoardSources,
  presence: BotsPresence,
  drawn?: string,
): Board {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  const markState = useSyncExternalStore(marks.subscribe, marks.get);
  const outboxes = useSyncExternalStore(link.subscribe, () => link.get().channels?.outboxes);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mark that rose is a new `markState`
  return useMemo(
    () => buildBoard({ reading, history, marks, presence, outboxes, ...(drawn && { drawn }) }),
    [reading, history, marks, markState, drawn, presence, outboxes],
  );
}

/**
 * The rows of `Done` asked for, none while it is folded (folded again each time the list is shown anew), and the setter of that
 * count. Asked again when a channel listed meanwhile takes the floor away (`lacksFloor`): its first page is read for `Done` to show.
 */
function useShownDone(pages: History | undefined, lacksFloor: boolean) {
  const [shownDone, setShownDone] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the floor lost is what asks again
  useEffect(() => {
    if (!pages || shownDone === 0) return;
    pages.wantDone(shownDone);
    return () => pages.wantDone(0);
  }, [pages, shownDone, lacksFloor]);
  return [shownDone, setShownDone] as const;
}

/** What a list draws beside the board's rows. */
interface Listing {
  readonly reading: ReadingState;
  /** The rows of a group, `done` for the ones of `Done` shown, by channel under their headings. */
  sections(group: Group, rows: readonly Row[]): Section[];
  readonly blank: "loading" | "none" | undefined;
  /** `unreadChannelsLine`, said by an empty board of no channel. */
  readonly unread: string | undefined;
  /** The first pages are on their way. */
  readonly filling: boolean;
  /** A thread is on its way: the counts may lack it. */
  readonly counting: boolean;
  /** Older sessions are being read. */
  readonly asking: boolean;
  readonly done: {
    /** The rows of `Done` asked for, none while it is folded. */
    readonly shown: number;
    readonly rows: readonly Row[];
    /** Whether the group stands. */
    readonly listed: boolean;
    /** Whether `Show 20 more` stands. */
    readonly more: boolean;
    toggle(): void;
    grow(): void;
  };
}

/**
 * What a list of `board` draws beside its rows: whether it stands empty, the channels' headings, more to read, and the fold of `Done`.
 * `open`: the place of the thread open beside the list, whose row no fold hides.
 */
export function useListing(
  { reading: store, folds }: BoardSources,
  board: Board,
  online: boolean,
  open?: string,
): Listing {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  const folded = useSyncExternalStore(folds.subscribe, folds.get);
  const { pages } = store;
  const channels = useMemo(() => listedChannels(reading), [reading]);
  const look = useMemo(() => rowLooks(reading), [reading]);
  const blank = useBoardBlank({ board, channels, history, pages, online });
  const [shown, setShown] = useShownDone(pages, board.lacksFloor);
  const older = pages?.boardHasMore(board.horizonChannel, channels) ?? false;
  const heading = useMemo(() => headingLooks(board, reading), [board, reading]);
  const sections = (group: Group, rows: readonly Row[]): Section[] =>
    byChannel(rows).map(({ channel, rows: all }) => {
      const { bot, path } = heading(channel);
      const shut = folding(group) && isShut(group, folded?.[channel]);
      return {
        channel,
        key: `${group}/${channel}`,
        name: channelName(channel, reading),
        path,
        ...(bot !== undefined && { bot: senderName(bot, reading) }),
        botOf: (row) => (bot === undefined ? look(row).bot : undefined),
        ...(group !== "done" && { count: all.length }),
        ...(folding(group) && {
          fold: {
            shut,
            // The groups that fold are the newest first.
            newest: all[0] as Row,
            toggle: () => folds.set(channel, pressed(group, folds.get()?.[channel])),
          },
        }),
        rows: shut ? all.filter((row) => stays(row, open)) : all,
      };
    });
  return {
    reading,
    sections,
    // No heading is drawn before the folds are read: a channel would open or shut under the pointer.
    blank: blank ?? (folded === undefined ? "loading" : undefined),
    unread: channels.length === 0 ? unreadChannelsLine(history) : undefined,
    filling: isFilling(history, online),
    counting: isComing(history),
    asking: history.boardAsking,
    done: {
      shown,
      rows: board.done.slice(0, shown),
      listed: board.done.length > 0 || older,
      more: shown > 0 && (board.done.length > shown || older),
      toggle: () => setShown(shown > 0 ? 0 : DONE_ROWS),
      grow: () => setShown(shown + DONE_ROWS),
    },
  };
}

/** The row's time in words: by the second for a running turn, else by the minute. None for a turn with no start. */
export function useTimeWords(row: Row): string | undefined {
  const now = useNow(row.time.is === "turn" ? 1000 : 60_000);
  return timeWords(row.time, now);
}
