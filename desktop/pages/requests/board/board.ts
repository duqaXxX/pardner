/**
 * The sessions board (sessions board design 3 and 4.2): every session of the listed channels as a row in one
 * of four groups, waiting for the owner, running, recent and ended, with the order of each, the counts, the header's words and what the
 * history's board go reads. A pure value over the reading model and a clock.
 */

import { type BotsPresence, isAway } from "../../shared/presence.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { memo, waiting as waitingIn } from "../../shared/reading/derived.ts";
import { type BoardInputs, ENDED_FIRST } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName, senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { HistoryState } from "../../shared/reading/store.ts";
import { isSession, type Thread } from "../../shared/reading/thread.ts";
import { sectionPath, treeOf } from "../../sidebar/model/tree.ts";
import { placeKey, type ReadMarks } from "./read-marks.ts";
import { offlineSession, type Row, type Session, sessionOf } from "./rows.ts";

/** How far back an ended session still counts as recent. */
const RECENT_SPAN = 6 * 3_600_000;

export interface Board {
  readonly waiting: readonly Row[];
  readonly running: readonly Row[];
  /** Never folded. */
  readonly recent: readonly Row[];
  /** The ended rows older than six hours, all those loaded: the first `ENDED_FIRST` show until `Show more`. */
  readonly ended: readonly Row[];
  /** The clock the two ended groups are cut by. */
  readonly now: number;
  /** The time before which an ended session is not shown yet; none with no horizon. */
  readonly horizon?: number;
  /** The channel whose next page moves the horizon. */
  readonly horizonChannel?: Hex;
  /** Whether a listed channel that is not done has no floor time yet: no ended row is shown. */
  readonly lacksFloor: boolean;
  /** The newest message of a thread whose root is not held, in a channel not done. */
  readonly unrootedAt?: number;
  /** Whether the history holds every session of the last six hours. */
  readonly recentComplete: boolean;
  /** The count beside the Recent heading: only when the set is complete. */
  readonly recentCount?: number;
  /** The ended rows folded away. */
  readonly endedHidden: number;
  readonly waitingTotal: number;
  /** The header's words under `Sessions`. */
  readonly summary: string;
}

/** The channels the sidebar lists, by id: every one read but the hidden Panels one. */
export const listedChannels = (reading: ReadingState): readonly Hex[] =>
  [...reading.channels.keys()].filter((id) => id !== reading.arrangement.panels).sort();

/** What a row's line names: the `#channel`, the bot's name and the sections the channel sits in. */
export function rowLooks(reading: ReadingState) {
  const held = listedChannels(reading).map((id) => ({ id, waiting: 0 }));
  const tree = treeOf(held, reading.arrangement.sections);
  return (row: Pick<Row, "channel" | "bot">) => ({
    channel: channelName(row.channel, reading),
    bot: senderName(row.bot, reading),
    path: sectionPath(tree, row.channel),
  });
}

/** The count on the sidebar's `Sessions` entry, without the rows: the sum of the channels' badges. */
export const waitingTotal = (
  reading: ReadingState,
  channels: readonly Hex[] = listedChannels(reading),
): number =>
  channels.reduce((total, id) => {
    const channel = reading.channels.get(id);
    return total + (channel ? waitingIn(channel) : 0);
  }, 0);

/** Whether the row of a session has a reply the owner has not read: an ended one, not the thread the window draws. */
const unreadRow = (
  group: Session["group"],
  id: Hex,
  thread: Thread,
  marks: Pick<ReadMarks, "isUnread"> | undefined,
  drawn: string | undefined,
): boolean =>
  group === "ended" && placeKey(id, thread.key) !== drawn && marks?.isUnread(id, thread) === true;

/**
 * The listed channels holding a session the board's rows mark unread, those it has not drawn yet included, their ids joined by commas: a
 * value a subscriber can compare.
 */
export const unreadChannels = (
  reading: ReadingState,
  marks: Pick<ReadMarks, "isUnread">,
  drawn?: string,
): string =>
  listedChannels(reading)
    .filter((id) => unreadThreads(reading, id, marks, drawn) !== "")
    .join(",");

/** The keys of `id`'s threads that hold such a session, joined by commas: what its list marks. */
export const unreadThreads = (
  reading: ReadingState,
  id: Hex,
  marks: Pick<ReadMarks, "isUnread">,
  drawn?: string,
): string => {
  const channel = reading.channels.get(id);
  if (!channel) return "";
  const keys: string[] = [];
  for (const thread of channel.threads.values()) {
    // The mark first: a row's words are worked out only for a thread not read.
    if (!isSession(thread) || !marks.isUnread(id, thread)) continue;
    const session = sessionOf(thread, channel);
    if (session && unreadRow(session.group, id, thread, marks, drawn)) keys.push(thread.key);
  }
  return keys.join(",");
};

/** Whether the history reaches back past `now` less six hours in every listed channel, and no thread with no root holds a message since. */
export function recentIsComplete(
  horizon: number | undefined,
  lacksFloor: boolean,
  unrootedAt: number | undefined,
  now: number,
): boolean {
  const cut = now - RECENT_SPAN;
  // A session at the horizon exactly is held; a message exactly six hours back is recent.
  return (
    !lacksFloor &&
    (horizon === undefined || horizon <= cut) &&
    (unrootedAt === undefined || unrootedAt < cut)
  );
}

/** The newest message of a thread of `channel` whose root is not held: that thread's session has no row until its root is paged in. */
const newestUnrooted = memo((channel: Channel): number | undefined => {
  if (![...channel.threads.values()].some((thread) => !thread.root)) return undefined;
  let newest: number | undefined;
  for (const { key, time } of channel.messages) {
    const thread = channel.threads.get(channel.threadOf.get(key) ?? "");
    if (thread && !thread.root && (newest === undefined || time > newest)) newest = time;
  }
  return newest;
});

/** The ended rows, newest first, each in the group `now` puts it in; a row that keeps its group keeps its object. */
function split(rows: readonly Row[], now: number): Pick<Board, "recent" | "ended"> {
  const recent: Row[] = [];
  const ended: Row[] = [];
  for (const row of rows) {
    // A reply after `now` (the bot's clock runs ahead) is recent, and one exactly six hours back still is.
    const group = row.at >= now - RECENT_SPAN ? "recent" : "ended";
    (group === "recent" ? recent : ended).push(row.group === group ? row : { ...row, group });
  }
  return { recent, ended };
}

/** The board's counts, which follow from its rows and its clock. */
function counted(
  board: Pick<Board, "recent" | "ended" | "horizon" | "lacksFloor" | "unrootedAt" | "now">,
) {
  const { horizon, lacksFloor, unrootedAt, now } = board;
  const recentComplete = recentIsComplete(horizon, lacksFloor, unrootedAt, now);
  return {
    recentComplete,
    ...(recentComplete && { recentCount: board.recent.length }),
    endedHidden: Math.max(0, board.ended.length - ENDED_FIRST),
  };
}

function summaryOf(waiting: readonly Row[], running: readonly Row[]): string {
  const parts = [
    ...(waiting.length > 0 ? [`${waiting.length} waiting for you`] : []),
    ...(running.length > 0 ? [`${running.length} running`] : []),
  ];
  if (parts.length === 0) return "Nothing waiting, nothing running";
  const channels = new Set([...waiting, ...running].map((row) => row.channel)).size;
  parts.push(`across ${channels === 1 ? "1 channel" : `${channels} channels`}`);
  return parts.join(" \u00b7 ");
}

export interface BoardWorld {
  readonly reading: ReadingState;
  /** The channels held whole, and each channel's floor: a position at or above which every message is held. */
  readonly history: Pick<HistoryState, "done" | "floors">;
  readonly now: number;
  /** Their order breaks a tie; `listedChannels` where absent. */
  readonly channels?: readonly Hex[];
  /** Says which ended rows hold a reply not read; none does where absent. */
  readonly marks?: Pick<ReadMarks, "isUnread">;
  /** The `placeKey` of the thread the right column draws, which shows no dot: it cannot flash between a reply and the mark it writes. */
  readonly drawn?: string;
  /** Says which running rows are of a bot that is offline; none is where absent. */
  readonly presence?: BotsPresence | undefined;
}

/** `session` under `presence`, applied to what `sessionOf` keeps by thread, so that a change of presence reads no stale row. */
const present = (session: Session, presence: BotsPresence | undefined): Session =>
  presence && session.chip === "Running" && isAway(session.bot, presence)
    ? offlineSession(session)
    : session;

/** The board of `world`. With `marks`, the first one built with an ended session that has a reply may set their floor. */
export function buildBoard(world: BoardWorld): Board {
  const { reading, now, marks, drawn } = world;
  const { done, floors } = world.history;
  const channels = world.channels ?? listedChannels(reading);

  const rows: Row[] = [];
  for (const id of channels) {
    const channel = reading.channels.get(id);
    if (!channel) continue;
    for (const thread of channel.threads.values()) {
      const held = isSession(thread) ? sessionOf(thread, channel) : undefined;
      if (!held) continue;
      const session = present(held, world.presence);
      const place = placeKey(id, thread.key);
      const unread = unreadRow(session.group, id, thread, marks, drawn);
      rows.push({ ...session, channel: id, thread: thread.key, place, unread });
    }
  }

  const order = new Map(channels.map((id, place) => [id, place]));
  /** The channel listed first, then the key. */
  const before = (a: Row, b: Row): number =>
    (order.get(a.channel) ?? 0) - (order.get(b.channel) ?? 0) || (a.thread < b.thread ? -1 : 1);
  const newest = (a: Row, b: Row): number => b.at - a.at || before(a, b);
  // The running group's three kinds, each ordered by its own key so that the order is a consistent one: the turns with a start, the longest
  // first; the rows with no turn to count, the newest reply first; the queued ones, the one sent first first.
  const kind = ({ time }: Row): number =>
    time.is === "waited" ? 2 : time.is === "turn" && time.since !== undefined ? 0 : 1;
  const since = ({ time }: Row): number => (time.is === "turn" ? (time.since ?? 0) : time.at);
  const group = (name: Row["group"]) => rows.filter((row) => row.group === name);
  const waiting = group("waiting").sort((a, b) => since(a) - since(b) || before(a, b));
  const running = group("running").sort(
    (a, b) =>
      kind(a) - kind(b) ||
      (kind(a) === 0 ? since(a) - since(b) || before(a, b) : since(a) - since(b) || newest(a, b)),
  );

  // The horizon: a channel not done holds every message from its floor on, so the newest of the floors' times is where the ended sessions
  // are complete.
  let horizon: number | undefined;
  let horizonChannel: Hex | undefined;
  let lacksFloor = false;
  let unrootedAt: number | undefined;
  for (const id of channels) {
    if (done.has(id)) continue;
    const channel = reading.channels.get(id);
    const floor = floors.get(id);
    const time =
      floor === undefined ? undefined : channel?.messages.find((m) => m.position >= floor)?.time;
    if (!channel || time === undefined) {
      lacksFloor = true;
      continue;
    }
    const unrooted = newestUnrooted(channel);
    if (unrooted !== undefined) unrootedAt = Math.max(unrooted, unrootedAt ?? unrooted);
    if (horizon === undefined || time > horizon) {
      horizon = time;
      horizonChannel = id;
    }
  }
  if (lacksFloor) {
    horizon = undefined;
    horizonChannel = undefined;
  }

  const from = horizon ?? Number.NEGATIVE_INFINITY;
  const atRest = lacksFloor ? [] : group("ended").filter((row) => row.at >= from);
  const cut = {
    ...split(atRest.sort(newest), now),
    now,
    lacksFloor,
    ...(horizon !== undefined && { horizon }),
    ...(unrootedAt !== undefined && { unrootedAt }),
  };
  return {
    ...cut,
    ...counted(cut),
    ...(horizonChannel !== undefined && { horizonChannel }),
    waiting,
    running,
    waitingTotal: waitingTotal(reading, channels),
    summary: summaryOf(waiting, running),
  };
}

/** The same board at a later clock, with no message and no page: the older rows move to Ended. An earlier clock changes nothing. */
export function regrouped(board: Board, now: number): Board {
  if (now <= board.now) return board;
  const { recentCount: _, ...rest } = board;
  const cut = { ...rest, ...split([...board.recent, ...board.ended], now), now };
  return { ...cut, ...counted(cut) };
}

/** What the history's board go reads of the board (`History.setBoard`). */
export function boardInputs(world: Pick<BoardWorld, "reading" | "history" | "now">): BoardInputs {
  const channels = listedChannels(world.reading);
  const board = buildBoard({ ...world, channels });
  return {
    channels,
    shownEnded: board.recent.length + board.ended.length,
    recent: board.recent.length,
    recentComplete: board.recentComplete,
    horizonChannel: board.horizonChannel,
  };
}

/** The count beside the Ended heading: only when it is the total, that is with no `more` history to load. */
export const endedCount = (board: Board, more: boolean): number | undefined =>
  more ? undefined : board.ended.length;

/** The words of the link under the folded group; none when no row is hidden. */
export const showMoreWords = (board: Board, more: boolean): string | undefined =>
  board.endedHidden === 0 ? undefined : more ? "Show more" : `Show ${board.endedHidden} more`;

/** The rows on screen, top to bottom: the keyboard reaches no row folded away. */
export const visible = (board: Board, showingAllEnded: boolean): readonly Row[] => [
  ...board.waiting,
  ...board.running,
  ...board.recent,
  ...(showingAllEnded ? board.ended : board.ended.slice(0, ENDED_FIRST)),
];

/** The selection after an arrow: `step` rows from `current`, held at the two ends; the first row when `current` is none of them. */
export function moved(
  current: string | undefined,
  step: number,
  places: readonly string[],
): string | undefined {
  const at = current === undefined ? -1 : places.indexOf(current);
  if (at < 0) return places[0];
  return places[Math.min(Math.max(at + step, 0), places.length - 1)];
}
