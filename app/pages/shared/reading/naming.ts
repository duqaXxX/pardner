/**
 * How the screens name what the model holds and word what it says: senders, bots, channels and
 * their pictures, a message and a thread, times and day separators. Names and titles are another device's text: they stay strings, and nothing
 * here logs or throws one. Times are milliseconds since the epoch.
 */
import { KIND_PROMPT } from "../../../../src/protocol/kinds.ts";
import { compareNames } from "../../../../src/text.ts";
import { shownInProse } from "../markdown/marks.ts";
import { entries } from "./derived.ts";
import { type Hex, refKey } from "./ids.ts";
import type { LineFields, Message } from "./message.ts";
import type { BusyThread } from "./owner-request.ts";
import { personIcon, personName, type ReadingState } from "./reading.ts";
import {
  isRunLine,
  isTurnEnd,
  type RequestStatus,
  type SessionState,
  sentAnyway,
  type Thread,
} from "./thread.ts";

// MARK: senders, bots, channels

/** The first eight hex digits of an id: enough to tell apart the few devices and channels of one person. */
export const shortId = (id: Hex): string => id.slice(0, 8);

/**
 * What the owner gave a bot (bot card design 4): this Mac's pending edit, a removal being no value; else the card's
 * value once the bot holds one; else `old`, this Mac's own copy.
 */
export function ownerText(
  id: Hex,
  reading: ReadingState,
  field: "name" | "description",
  old: string | undefined,
): string | undefined {
  const pending = reading.botCards.get(id)?.[field];
  if (pending !== undefined) return pending ?? undefined;
  const card = reading.profiles.get(id)?.card;
  return typeof card === "object" ? card[field] : old;
}

/** Whether a bot's profile, as read, says it takes a card (bot card design 1). */
export const takesCard = (profiles: ReadingState["profiles"], id: Hex): boolean =>
  profiles.get(id)?.card !== undefined;

/** The name a bot or its owner chose for it: the display name the owner gave it, else its profile's (its handle), else the one the names tell. */
const chosenName = (id: Hex, reading: ReadingState): string | undefined =>
  ownerText(id, reading, "name", reading.botNames.get(id)) ??
  reading.profiles.get(id)?.name ??
  reading.names.devices.get(id);

/** A bot's name without its short id: `chosenName`, else the label its pairing string gave. */
export const namedBot = (id: Hex, reading: ReadingState): string | undefined =>
  chosenName(id, reading) ?? reading.botLabels.get(id);

/** The description the owner gave a bot, if any; `old` is this Mac's own copy, which its note holds. */
export const botDescription = (id: Hex, reading: ReadingState, old?: string): string | undefined =>
  ownerText(id, reading, "description", old);

/** A bot's name, bare, to match, to sort and for an initial: `namedBot`, else the short id. No other place decides it. */
export const botName = (id: Hex, reading: ReadingState): string =>
  namedBot(id, reading) ?? shortId(id);

/** Whether `botName` came down to the pairing label, a claim of the pairing string and not a name the owner or the bot chose. */
export const isLabel = (id: Hex, reading: ReadingState): boolean =>
  chosenName(id, reading) === undefined && reading.botLabels.has(id);

/** `botName` as the app draws it: a pairing label in quotes, as the claim it is. */
export const shownBot = (id: Hex, reading: ReadingState): string =>
  isLabel(id, reading) ? `\u201c${botName(id, reading)}\u201d` : botName(id, reading);

/** Whether `id` is a bot: the device log names it one, or it published a profile, which only a bot can. */
export const isBot = (id: Hex, reading: ReadingState): boolean =>
  reading.ownBots.has(id) || reading.profiles.has(id);

/** The order of two bots in every list: by name, numbers as numbers (`compareNames`), the id breaking a tie. */
export const byName = (
  a: { readonly id: Hex; readonly name: string },
  b: { readonly id: Hex; readonly name: string },
): number => compareNames(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The bots of `ids` in the order of every list (`byName`), each with its bare name and the one drawn. */
export const orderedBots = (
  ids: Iterable<Hex>,
  reading: ReadingState,
): { id: Hex; name: string; shown: string }[] =>
  [...ids]
    .map((id) => ({ id, name: botName(id, reading), shown: shownBot(id, reading) }))
    .sort(byName);

/** A sender's name, bare, for the initial of its mark: a bot by `botName`, an app of the person's own by the person's name, any other by its device's. */
export function bareSenderName(id: Hex, reading: ReadingState): string {
  if (isBot(id, reading) || reading.botNames.has(id) || reading.botCards.has(id))
    return botName(id, reading);
  const person = reading.ownApps.has(id) ? personName(reading.names) : undefined;
  return person ?? reading.names.devices.get(id) ?? shortId(id);
}

/** A sender as a message draws it: `bareSenderName`, a pairing label in quotes (`shownBot`). */
export const senderName = (id: Hex, reading: ReadingState): string =>
  isLabel(id, reading) ? shownBot(id, reading) : bareSenderName(id, reading);

/** A bot's name as marked text. */
export const botNameOf = (reading: ReadingState, bot: Hex): string =>
  shownInProse(senderName(bot, reading));

/** The pictures of a bot, best first (bot card design 4); with `keep` false, those it shows once the owner removes his. */
function ofBot(id: Hex, reading: ReadingState, keep: boolean) {
  const card = reading.profiles.get(id)?.card;
  const pending = keep ? reading.botCards.get(id)?.picture : null;
  if (pending) return [pending];
  const icon = reading.profiles.get(id)?.icon;
  // A removal not stored yet: the icon of a card with a picture is still the owner's.
  if (pending === null) return typeof card === "object" && card.picture ? [] : [icon];
  return typeof card === "object" ? [icon] : [reading.botAvatars.get(id), icon];
}

/**
 * The pictures a sender's mark may be drawn from, best first, none for the initial: the page draws the first that decodes, so that an avatar
 * that does not gives way to the profile's icon. An app of the person's own has the person's picture. `avatar: false` leaves the owner's picture
 * out: what the bot shows once the owner removes it.
 */
export function botPictures(id: Hex, reading: ReadingState, avatar = true): readonly Uint8Array[] {
  const held = reading.ownApps.has(id) ? [personIcon(reading.names)] : ofBot(id, reading, avatar);
  return held.filter((picture) => picture !== undefined);
}

/** Whether a picture of the owner's is drawn for a bot, which `Remove picture` can take away. */
export function ownPicture(id: Hex, reading: ReadingState): boolean {
  const pending = reading.botCards.get(id)?.picture;
  if (pending !== undefined) return pending !== null;
  const card = reading.profiles.get(id)?.card;
  return typeof card === "object" ? card.picture === true : reading.botAvatars.has(id);
}

/** A channel's name without its `#`, for a row that draws the `#` in a colour of its own: its name when one shows, else its short id. */
export const bareChannelName = (
  id: Hex,
  reading?: { readonly names: Pick<ReadingState["names"], "channels"> },
): string => reading?.names.channels.get(id) ?? shortId(id);

/** A channel in the sidebar and the header; without `reading`, by its short id, where no names are read. */
export const channelName = (id: Hex, reading?: ReadingState): string =>
  `#${bareChannelName(id, reading)}`;

const characters = new Intl.Segmenter();

/** The initial drawn where there is no picture: the first character as it is read, upper-cased, else `?`. */
export function initial(name: string): string {
  const [first] = characters.segment(name);
  return first ? first.segment.toUpperCase() : "?";
}

/** The `@name` a prompt opens its text with: only a prompt that reads and names its bot. */
export const mention = (message: Message, reading: ReadingState): string | undefined =>
  message.kind === KIND_PROMPT && message.body.is !== "unreadable" && message.to !== undefined
    ? `@${senderName(message.to, reading)}`
    : undefined;

// MARK: a message and a thread

/** What stands for `count` messages that cannot be read, one after another. */
export const unreadableWords = (count: number): string =>
  count === 1
    ? "This message cannot be read on this device."
    : `${count} messages cannot be read on this device.`;

/** The text a message shows, as written: it is read as Markdown where it is drawn. */
export function shownText({ body }: Message): string {
  switch (body.is) {
    case "text":
    case "part":
    case "answer":
      return body.markdown;
    case "prompt":
      return body.text;
    case "request":
    case "file":
      return body.title;
    case "reply":
      return "Answered";
    case "edit":
      return body.withdrawn ? "Withdrawn" : body.answered ? "Answered" : (body.markdown ?? "");
    case "unreadable":
      return unreadableWords(1);
    case "line":
    case "line-edit":
      return body.fields.title;
    default:
      return "";
  }
}

/** A line feed alone: with a carriage return before it the two are one character, a grapheme cluster, and end no line here. */
const LINE_FEED = /(?<!\r)\n/;

/** The thread's title: the session's own, else the first line of its opening message that holds anything. */
export const threadTitle = (thread: Thread): string =>
  thread.sessionTitle ??
  (thread.root &&
    shownText(thread.root)
      .split(LINE_FEED)
      .find((line) => line.trim() !== "")) ??
  "";

/** The session's own title as a panel draws it: prose, so a direction override is written as its number and marks past the 30th are counted. */
export const shownSessionTitle = (thread: Thread): string | undefined =>
  thread.sessionTitle === undefined ? undefined : shownInProse(thread.sessionTitle);

/** `threadTitle` as a thread card draws it, marked as `shownSessionTitle` is. */
export const shownTitle = (thread: Thread): string => shownInProse(threadTitle(thread));

/** `shownTitle` where a session must be named: one with no title and no text reads `Untitled session`. */
export const sessionName = (thread: Thread): string =>
  shownTitle(thread).trim() || "Untitled session";

/** The replies after the opening message: a line is no reply, nor is a work's end, a scheduled run's line or the card of a message sent anyway, and the segments of one answer are one. */
export function replies(thread: Thread): number {
  const answers = new Set<string>();
  let count = 0;
  for (const entry of entries(thread)) {
    // A run of messages that cannot be read is the one row a panel draws.
    if (entry.is === "unreadable") count++;
    else if (entry.item.item === "answer") answers.add(refKey(entry.item.ref));
    else if (entry.item.item === "message") {
      const m = entry.item;
      if (!isTurnEnd(thread, m) && !isRunLine(thread, m) && !sentAnyway(thread, m)) count++;
    }
  }
  return count + answers.size;
}

/** The time of the thread's newest message or answer, for the summary under the opening message. */
export function lastTime(thread: Thread): number | undefined {
  let last = thread.lastReply;
  for (const item of thread.items)
    if (item.item === "message" && (last === undefined || item.time > last)) last = item.time;
  return last;
}

/** The count of a thread's replies, as its summary words it. */
export const repliesWords = (count: number): string =>
  count === 1 ? "1 reply" : `${count} replies`;

/** The words on the rule under the opening message: none while nothing but lines answered. */
export const dividerWords = (count: number): string | undefined =>
  count > 0 ? repliesWords(count) : undefined;

/** What a request says of itself once it is not the owner's to answer, or while no card can answer it. */
export const requestWords = (status: RequestStatus): string => {
  if (status.is === "open") return "Waiting for you";
  if (status.is === "withdrawn") return "Withdrawn";
  return status.is === "rewritten" ? status.markdown : "Answered";
};

const AT_WORK = "Another session is working in this folder";

/** What a held message waits on: the session at work in the same folder, by its title when this page holds its thread. */
export function busy(other: BusyThread | undefined, reading: ReadingState): string {
  const thread = other && reading.channels.get(other.channel)?.threads.get(other.key);
  const title = thread && shownTitle(thread);
  return title ? `${AT_WORK}: ${title}` : `${AT_WORK}.`;
}

/** `busy` as a whole sentence, for words that go on after it (#682): a full stop is added where the words do not end their own. */
export function busySentence(other: BusyThread | undefined, reading: ReadingState): string {
  const words = busy(other, reading).trimEnd();
  return /[.?!…]$/.test(words) ? words : `${words}.`;
}

// MARK: a session's state

const STATE_WORDS: Record<SessionState, string> = {
  idle: "Idle",
  running: "Running",
  waiting: "Waiting for you",
};

/** The words of a session's state. */
export const stateWords = (state: SessionState): string => STATE_WORDS[state];

/** The state word a summary and a panel's header show: only a session that runs or waits writes one. */
export const statePill = (state: SessionState): string | undefined =>
  state === "idle" ? undefined : STATE_WORDS[state];

/** What a session that runs says in place of its state while its bot is offline. */
export const OFFLINE_STATE = "Bot offline";

/** The words of the row above the composer: none while idle; while running, the count of the tasks that run. */
export function activityWords(state: SessionState, tasks: number): string | undefined {
  if (state !== "running") return statePill(state);
  if (tasks === 0) return "Working…";
  return `Working · ${taskCount(tasks)} running`;
}

/** How many tasks, in words. */
export const taskCount = (tasks: number): string => (tasks === 1 ? "1 task" : `${tasks} tasks`);

/** What a task is called in the lists: a typed agent's type with the task it was given, else that task or the line's title alone, as prose. */
export function taskWords({ agent, agentType, title }: LineFields): {
  name: string;
  task?: string;
} {
  if (agent === undefined || agentType === undefined) return { name: shownInProse(agent ?? title) };
  return { name: shownInProse(agentType), task: shownInProse(agent) };
}

/** The time a line has run, as the terminal counts it: `12s`, `1m 05s`, `1h 02m`. */
export function elapsed(milliseconds: number): string {
  const s = Math.max(0, Math.trunc(milliseconds / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.trunc(s / 60)}m ${two(s % 60)}s`;
  return `${Math.trunc(s / 3600)}h ${two(Math.trunc((s % 3600) / 60))}m`;
}

/** `Running` and, when the line is timed, the time since it started. */
export const runningWords = (since: number | undefined, now: number): string =>
  since === undefined ? "Running" : `Running · ${elapsed(now - since)}`;

/** The length of a turn's work from the length the bot wrote: `worked for 9s` beside a reply's time, `Worked for 9s` as a line of its own. */
export const worked = (duration: string, asLine = false): string =>
  `${asLine ? "Worked" : "worked"} for ${duration}`;

// MARK: times, in the page's `Intl`

/** The locale and the time zone a time is written in: the page's own where absent, and a test fixes them. */
export interface Region {
  readonly locale?: string;
  readonly timeZone?: string;
}

/** The furthest a date goes either side of the epoch: a sender's header can name a time past it, which `Intl` would throw at. */
const FURTHEST = 8.64e15;
/** `ms` brought within what a `Date` holds. */
export const dated = (ms: number): number => Math.max(-FURTHEST, Math.min(FURTHEST, ms));

/** A formatter made at each use, so that a change of the system's time zone shows at the next one. */
const formatter = ({ locale, timeZone }: Region, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone });

/** A short time of day: the hour and the minute in two digits, with `AM` and `PM` where the locale counts in 12 hours. */
export const time = (ms: number, region: Region = {}): string =>
  formatter(region, { hour: "2-digit", minute: "2-digit" }).format(dated(ms));

/** `time` with its seconds, as an agent's view says when a run started and ended. */
export const preciseTime = (ms: number, region: Region = {}): string =>
  formatter(region, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(dated(ms));

/** `time` without its day period, for the column beside a bot's text, whose tooltip says it whole. */
export const bareTime = (ms: number, region: Region = {}): string =>
  formatter(region, { hour: "2-digit", minute: "2-digit" })
    .formatToParts(dated(ms))
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();

/** The date and the time of a message, for the tooltip of its time. */
export const dateTime = (ms: number, region: Region = {}): string =>
  formatter(region, { dateStyle: "medium", timeStyle: "short" }).format(dated(ms));

/** Reads the calendar day a moment falls on in the region's time zone, the machine's when it names none, as its year and a count of days. */
export function calendar({ timeZone }: Region): (ms: number) => { year: number; day: number } {
  // Counted on UTC's calendar, whose days are all as long: the day before one is one less, whatever the clocks did.
  const counted = (year: number, month: number, day: number) => ({
    year,
    day: Date.UTC(year, month - 1, day) / 86_400_000,
  });
  // `Date` reads the machine's own zone, far cheaper than the `Intl` parts of each row, which only a named zone needs.
  if (timeZone === undefined)
    return (ms) => {
      const date = new Date(dated(ms));
      return counted(date.getFullYear(), date.getMonth() + 1, date.getDate());
    };
  const parts = formatter(
    { locale: "en-US", timeZone },
    { year: "numeric", month: "numeric", day: "numeric" },
  );
  return (ms) => {
    const of: Record<string, number> = {};
    for (const part of parts.formatToParts(dated(ms))) of[part.type] = Number(part.value);
    const { year = 0, month = 1, day = 1 } = of;
    return counted(year, month, day);
  };
}

/** How long ago `ms` was, while that is less than a day; a time after `now` (the other clock runs ahead) reads `just now`. */
export function agoWithinDay(ms: number, now: number): string | undefined {
  const seconds = (now - ms) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.trunc(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.trunc(seconds / 3600)} h ago`;
  return undefined;
}

/**
 * When a session ended, or began to wait for the owner or in the queue: the clock, alone the same day, after `yesterday`, else after the
 * day and month, with the year when it is not the current one. A time after `now` reads as `now` does.
 */
export function endedWords(ms: number, now: number, region: Region = {}): string {
  const date = Math.min(ms, now);
  const read = calendar(region);
  const [then, today] = [read(date), read(now)];
  const clock = time(date, region);
  if (then.day === today.day) return clock;
  if (then.day === today.day - 1) return `yesterday ${clock}`;
  const year = then.year === today.year ? undefined : "numeric";
  return `${formatter(region, { day: "numeric", month: "short", year }).format(dated(date))} ${clock}`;
}

/** A scheduled run's line, from the bot's clock; the day separator above says the day. */
export const runLine = (ms: number, region: Region = {}): string =>
  `Scheduled task started at ${time(ms, region)}`;

/** The separator before each entry: the day's word for the first and at each change of day. An entry with no time has none and leaves the day as it was. */
export function dayLabels(
  times: readonly (number | undefined)[],
  now: number,
  region: Region = {},
): (string | undefined)[] {
  // One reader and one formatter for the whole list, which may be a channel's.
  const read = calendar(region);
  const date = formatter(region, { dateStyle: "medium" });
  const today = read(now).day;
  let current: number | undefined;
  return times.map((ms) => {
    if (ms === undefined) return undefined;
    const { day } = read(ms);
    if (day === current) return undefined;
    current = day;
    if (day === today) return "Today";
    return day === today - 1 ? "Yesterday" : date.format(dated(ms));
  });
}

/** A day's word for a separator: Today, Yesterday, else the date. */
export const day = (ms: number, now: number, region: Region = {}): string =>
  dayLabels([ms], now, region)[0] as string;

/** `Last reply HH:mm` for the summary, none while the thread has no time. */
export function lastReplyWords(thread: Thread, region: Region = {}): string | undefined {
  const last = lastTime(thread);
  return last === undefined ? undefined : `Last reply ${time(last, region)}`;
}
