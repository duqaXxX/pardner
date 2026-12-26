/**
 * The sessions board (sessions board design 3 and 4.2, thread state design 6): every session of the listed channels as a row in one
 * of six groups, waiting for the owner, running, and the four states of a thread at rest, with the order of each, the rows of a group by
 * channel with what their headings say, the header's words and what the history's board go reads. A pure value over the reading model.
 */

import type { Attention, OutboxItem } from "../../../host-interface.ts";
import { type BotsPresence, isAway } from "../../shared/presence.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { listedChannels, waiting as waitingIn } from "../../shared/reading/derived.ts";
import type { BoardInputs } from "../../shared/reading/history.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { channelName, senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { HistoryState } from "../../shared/reading/store.ts";
import { isSession, type Thread } from "../../shared/reading/thread.ts";
import { STATE_WORDS, stateView } from "../../shared/state/state.ts";
import { sectionPath, treeOf } from "../../sidebar/model/tree.ts";
import { placeKey, type ReadMarks } from "./read-marks.ts";
import { isAtRest, offlineSession, type Row, type Session, sessionOf } from "./rows.ts";

export interface Board {
  readonly waiting: readonly Row[];
  readonly running: readonly Row[];
  /** Never folded, the newest activity first. */
  readonly active: readonly Row[];
  readonly verify: readonly Row[];
  readonly publish: readonly Row[];
  /** The done rows at or above the horizon, the newest first: folded, and shown a page at a time. */
  readonly done: readonly Row[];
  /** The channel whose next page moves the horizon. */
  readonly horizonChannel?: Hex;
  /** Whether a listed channel that is not done has no floor time yet: no done row is shown. */
  readonly lacksFloor: boolean;
  /** The header's words under `Sessions`. */
  readonly summary: string;
}

/** The names of the sections a channel sits in, from the top level down. */
function sectionsOf(reading: ReadingState): (channel: Hex) => string[] {
  const held = listedChannels(reading).map((id) => ({ id, waiting: 0 }));
  const tree = treeOf(held, reading.arrangement.sections);
  return (channel) => sectionPath(tree, channel);
}

/** What a row's line names: the `#channel`, the bot's name and the sections the channel sits in. */
export function rowLooks(reading: ReadingState) {
  const sections = sectionsOf(reading);
  return (row: Pick<Row, "channel" | "bot">) => ({
    channel: channelName(row.channel, reading),
    bot: senderName(row.bot, reading),
    path: sections(row.channel),
  });
}

/** The rows of a group by channel, each channel's in the group's order, the channels in the order of their first row. */
export function byChannel(rows: readonly Row[]): { channel: Hex; rows: readonly Row[] }[] {
  const channels = new Map<Hex, Row[]>();
  for (const row of rows) {
    const held = channels.get(row.channel);
    if (held) held.push(row);
    else channels.set(row.channel, [row]);
  }
  return [...channels].map(([channel, rows]) => ({ channel, rows }));
}

/**
 * What a channel's headings say besides its name, over every row the board holds, `Done`'s included whether shown or not: the bot,
 * while the channel's sessions are all of one, and the sections it sits in, left out while every session of the board sits in the same.
 */
export function headingLooks(board: Board, reading: ReadingState) {
  const sections = sectionsOf(reading);
  const bots = new Map<Hex, Hex | undefined>();
  const paths = new Set<string>();
  for (const { channel, bot } of visible(board, board.done.length)) {
    bots.set(channel, bots.has(channel) && bots.get(channel) !== bot ? undefined : bot);
    paths.add(JSON.stringify(sections(channel)));
  }
  return (channel: Hex) => ({
    bot: bots.get(channel),
    path: paths.size > 1 ? sections(channel) : [],
  });
}

/** The count on the sidebar's `Sessions` entry, without the rows: the sum of the channels' badges. */
export const waitingTotal = (reading: ReadingState): number =>
  listedChannels(reading).reduce((total, id) => {
    const channel = reading.channels.get(id);
    return total + (channel ? waitingIn(channel) : 0);
  }, 0);

/**
 * Whether the row of a session has a reply the owner has not read: one at rest and not `Done`, not the thread the window draws. A `Done`
 * thread shows no dot (whole-threads design 4).
 */
const unreadRow = (
  group: Session["group"],
  id: Hex,
  thread: Thread,
  marks: Pick<ReadMarks, "isUnread"> | undefined,
  drawn: string | undefined,
): boolean =>
  group !== "done" &&
  isAtRest(group) &&
  placeKey(id, thread.key) !== drawn &&
  marks?.isUnread(id, thread) === true;

/**
 * The session of `thread` as the board's row, the channel's status filter, the lists' dots and a thread window's tab and head say it: at rest
 * it is in the group of the status shown (`stateView`: a pick still in `outbox` stands), and a running one whose bot `presence` says is away
 * reads `Bot offline`. None for a thread that is no session. Applied to what `sessionOf` keeps by thread, so that a change of outbox or
 * presence reads no stale value.
 */
export function shownSession(
  thread: Thread,
  channel: Channel,
  outbox: readonly OutboxItem[] | undefined,
  presence?: BotsPresence,
): Session | undefined {
  const session = isSession(thread) ? sessionOf(thread, channel) : undefined;
  if (!session) return undefined;
  if (isAtRest(session.group)) return { ...session, group: stateView(thread, outbox).state };
  return presence && session.chip === "Running" && isAway(session.bot, presence)
    ? offlineSession(session)
    : session;
}

/**
 * What `thread` of channel `id` asks of the owner: `waiting` when the board lists it in its waiting group (the menu bar's count is that group),
 * `unread` when `unreadRow` marks it, none otherwise. The rule behind the sidebar's and the lists' dots (`unreadThreads`) and a thread window's
 * tab. `outbox` is this device's in the channel.
 */
export function attentionOf(
  reading: ReadingState,
  id: Hex,
  thread: Thread,
  marks: Pick<ReadMarks, "isUnread">,
  outbox: readonly OutboxItem[] | undefined,
  drawn?: string,
): Attention | undefined {
  const channel = reading.channels.get(id);
  const session = channel && shownSession(thread, channel, outbox);
  if (!session) return undefined;
  if (session.group === "waiting") return "waiting";
  return unreadRow(session.group, id, thread, marks, drawn) ? "unread" : undefined;
}

/**
 * The listed channels holding a session the board's rows mark unread, those it has not drawn yet included, their ids joined by commas: a
 * value a subscriber can compare.
 */
export const unreadChannels = (
  reading: ReadingState,
  marks: Pick<ReadMarks, "isUnread">,
  outboxes: BoardWorld["outboxes"],
  drawn?: string,
): string =>
  listedChannels(reading)
    .filter((id) => unreadThreads(reading, id, marks, outboxes?.[id], drawn) !== "")
    .join(",");

/** The keys of `id`'s threads that hold such a session, joined by commas: what its list marks. */
export const unreadThreads = (
  reading: ReadingState,
  id: Hex,
  marks: Pick<ReadMarks, "isUnread">,
  outbox: readonly OutboxItem[] | undefined,
  drawn?: string,
): string => {
  const channel = reading.channels.get(id);
  if (!channel) return "";
  const keys: string[] = [];
  for (const thread of channel.threads.values()) {
    // The mark first: a row's words are worked out only for a thread not read.
    if (!isSession(thread) || !marks.isUnread(id, thread)) continue;
    if (attentionOf(reading, id, thread, marks, outbox, drawn) === "unread") keys.push(thread.key);
  }
  return keys.join(",");
};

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
  /** This device's messages on their way, by channel: a state picked here stands before it is read back. */
  readonly outboxes?: Readonly<Record<Hex, readonly OutboxItem[]>> | undefined;
  /** Their order breaks a tie; `listedChannels` where absent. */
  readonly channels?: readonly Hex[];
  /** Says which rows at rest hold a reply not read; none does where absent. */
  readonly marks?: Pick<ReadMarks, "isUnread">;
  /** The `placeKey` of the thread the right column draws, which shows no dot: it cannot flash between a reply and the mark it writes. */
  readonly drawn?: string;
  /** Says which running rows are of a bot that is offline; none is where absent. */
  readonly presence?: BotsPresence | undefined;
}

/** The board of `world`. With `marks`, the first one built with a session at rest that has a reply may set their floor. */
export function buildBoard(world: BoardWorld): Board {
  const { reading, marks, drawn } = world;
  const { done, floors } = world.history;
  const channels = world.channels ?? listedChannels(reading);

  const rows: Row[] = [];
  for (const id of channels) {
    const channel = reading.channels.get(id);
    if (!channel) continue;
    for (const thread of channel.threads.values()) {
      const session = shownSession(thread, channel, world.outboxes?.[id], world.presence);
      if (!session) continue;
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

  // The horizon: a channel not done holds every message from its floor on, so the newest of the floors' times is where the done sessions
  // are complete. The other groups are complete by the states and the threads the link holds (thread state design 5).
  let horizon: number | undefined;
  let horizonChannel: Hex | undefined;
  let lacksFloor = false;
  for (const id of channels) {
    if (done.has(id)) continue;
    const floor = floors.get(id);
    const time =
      floor === undefined
        ? undefined
        : reading.channels.get(id)?.messages.find((m) => m.position >= floor)?.time;
    if (time === undefined) {
      lacksFloor = true;
      continue;
    }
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
  return {
    waiting,
    running,
    active: group("active").sort(newest),
    verify: group("verify").sort(newest),
    publish: group("publish").sort(newest),
    done: lacksFloor
      ? []
      : group("done")
          .filter((row) => row.at >= from)
          .sort(newest),
    lacksFloor,
    ...(horizonChannel !== undefined && { horizonChannel }),
    summary: summaryOf(waiting, running),
  };
}

/** What the history's board go reads of the board (`History.setBoard`). */
export function boardInputs(world: Pick<BoardWorld, "reading" | "history">): BoardInputs {
  const channels = listedChannels(world.reading);
  const board = buildBoard({ ...world, channels });
  return { channels, shownDone: board.done.length, horizonChannel: board.horizonChannel };
}

/** The groups above `Done` with their headings, in screen order: the one list both apps' boards draw. */
export const OPEN_GROUPS = [
  { group: "waiting", title: "Waiting for you" },
  { group: "running", title: "Running" },
  { group: "verify", title: STATE_WORDS.verify },
  { group: "publish", title: STATE_WORDS.publish },
  { group: "active", title: STATE_WORDS.active },
] as const;

/** The rows on screen, top to bottom, with `shownDone` rows of `Done` open (none when folded): the keyboard reaches no row folded away. */
export const visible = (board: Board, shownDone: number): readonly Row[] => [
  ...OPEN_GROUPS.flatMap(({ group }) => board[group]),
  ...board.done.slice(0, shownDone),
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
