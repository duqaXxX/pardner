/**
 * A row of the sessions board (sessions board design 3): a session's title, its state chip, the detail
 * and its time. Pure over the reading model; which buttons a row offers is the view's, which reads the request. What an
 * agent or a bot wrote comes out marked.
 */
import type { WorkState } from "../../../../src/protocol/fields.ts";
import type { Work } from "../../../host-interface.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { boundFolder, type Channel } from "../../shared/reading/channel.ts";
import { memo, openLines, ownerRequest } from "../../shared/reading/derived.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { parseObject, refKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import { elapsed, endedWords, type Region, sessionName } from "../../shared/reading/naming.ts";
import type { OwnerRequest } from "../../shared/reading/owner-request.ts";
import {
  type AnswerGroup,
  isRunLine,
  lineState,
  newestPrompt,
  type PromptStatus,
  type Thread,
  threadState,
  type WorkLine,
  whyStopped,
} from "../../shared/reading/thread.ts";
import * as lines from "../../shared/rows/line.ts";
import { commandLine, shownLine, THEN_BYPASS, toolSubject } from "../cards/text.ts";
import { preview } from "./preview.ts";

/** The run first: a session that waits or runs, whatever its thread's state; one that does neither is in the group of that state. */
export type Group = "waiting" | "running" | WorkState;

/** A session at rest, in one of the four state groups: no buttons on its row, and the unread dot. */
export const isAtRest = (group: Group): group is WorkState =>
  group !== "waiting" && group !== "running";

/** The words of a row's state. `Waiting for you` is a request this device cannot read, which still waits for the owner. */
export type Chip =
  | "Needs approval"
  | "Asked you"
  | "Asks to send"
  | "Asks to take over"
  | "Waiting for you"
  | "Running"
  | "Bot offline"
  | "Queued"
  | "Ended"
  | "Interrupted"
  | "Not run";

/** The arc of a running session by its chip: it turns while it works, and stands still while it only waits to start or its bot is offline. */
export const workOf = (chip: Chip): Work => (chip === "Running" ? "running" : "still");

/** Whether the row draws the chip as a pill: only a state that adds to what its group and its icon say. */
export const isPill = (chip: Chip): boolean =>
  chip !== "Running" && chip !== "Ended" && chip !== "Waiting for you";

/** The detail of a row: `lead` in the line's own font, then `text`, in monospace when `monospaced`. */
export interface Detail {
  readonly lead?: string;
  readonly text: string;
  readonly monospaced: boolean;
  readonly notice?: Notice;
}

/** What of a request its row and its notification do not draw: `fixed` is never cut, `names` (an agent's) is. */
export interface Notice {
  readonly fixed: string;
  readonly names?: string;
}

/** A part of a detail in the order it is read: the dot is the joint between what is left out and the subject. */
type DetailPart =
  | { readonly is: "lead"; readonly text: string }
  | { readonly is: "subject"; readonly text: string; readonly monospaced: boolean }
  | { readonly is: "notice"; readonly notice: Notice }
  | { readonly is: "dot" };

/** A notice in one run of words: its fixed words, then the names of the fields it holds. */
const noticeWords = ({ fixed, names }: Notice): string =>
  names === undefined ? fixed : `${fixed}: ${names}`;

/**
 * The parts of a detail in the order they are read, with their joints, for the row to draw: what is left out stands
 * before a command or a path, which is cut at its end, and after a tool's name that stands alone, which the names of its fields must
 * not push out of sight.
 */
export function detailParts({ lead, text, monospaced, notice }: Detail): DetailPart[] {
  const subject: DetailPart = { is: "subject", text, monospaced };
  const first: DetailPart[] = lead === undefined ? [] : [{ is: "lead", text: lead }];
  if (notice === undefined) return [...first, subject];
  const left: DetailPart = { is: "notice", notice };
  const dot: DetailPart = { is: "dot" };
  return lead === undefined ? [subject, dot, left] : [...first, left, dot, subject];
}

/** The words of a detail in the order they are read, for a screen reader and a notification; the joint is not spoken. */
export function detailWords(detail: Detail): string[] {
  return detailParts(detail)
    .map((part) => {
      if (part.is === "dot") return undefined;
      return part.is === "notice" ? noticeWords(part.notice) : part.text;
    })
    .filter((word): word is string => Boolean(word));
}

/** The turn's start (none when nothing says when it began), since when it has waited, or when it ended. */
export type RowTime =
  | { readonly is: "turn"; readonly since?: number }
  | { readonly is: "waited" | "ended"; readonly at: number };

/** The words of a row's time at `now`: a running turn's length, none for a turn with no start, else the clock (`endedWords`). */
export function timeWords(time: RowTime, now: number, region?: Region): string | undefined {
  if (time.is === "turn") return time.since === undefined ? undefined : elapsed(now - time.since);
  return endedWords(time.at, now, region);
}

/** What a row says of its thread, whichever channel list and clock it stands in. */
export interface Session {
  readonly title: string;
  readonly bot: Hex;
  readonly group: Group;
  readonly chip: Chip;
  readonly detail?: Detail;
  readonly time: RowTime;
  /** The oldest open request of a waiting row, and what it asks. */
  readonly request?: Message;
  readonly owner?: OwnerRequest;
  /** What the order of the groups at rest reads: the bot's newest reply, else the opening message's time. */
  readonly at: number;
}

export interface Row extends Session {
  readonly channel: Hex;
  /** The thread's key. */
  readonly thread: string;
  /** `placeKey` of the two: what the keyboard's selection and the drawn thread name. */
  readonly place: string;
  /** A row at rest whose thread has a reply not read and is not the thread drawn. */
  readonly unread: boolean;
}

/** The title is semibold unless the session is at rest and was read. */
export const isBold = (row: Row): boolean => !isAtRest(row.group) || row.unread;

// `\v`, `\f` and U+0085 are marked as hidden by `shownLine`, so none of them breaks the line.
const BREAK = /\r\n|[\n\r\u2028\u2029]/g;

/** `text` as the row's one line: each line break written as `↵`, so that a second line cannot hide behind the first, then marked and cut. */
export const oneLine = (text: string): string => shownLine(text.replace(BREAK, " \u21b5 "));

/** The chip of a waiting session by what its request asks. */
export function chipOf(owner: OwnerRequest | undefined): Chip {
  switch (owner?.is) {
    case "permission":
    case "shell":
      return "Needs approval";
    case "question":
      return "Asked you";
    case "hold":
      return "Asks to send";
    case "terminal":
      return "Asks to take over";
    default:
      return "Waiting for you";
  }
}

/** The most names a notice holds, and the most characters drawn of each. */
const NAMES = 3;
const NAME_CHARACTERS = 40;
const PLAIN = /^[\x20-\x7e]$/;

// A field's name is an identifier: a line feed is `↵` and every other character beyond printable ASCII its number, so that none
// hides, breaks the line or passes for the dot that joins two parts. Cut as drawn, with no number split.
function fieldName(name: string): string {
  let drawn = "";
  for (const char of name) {
    const code = () => (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    const next = char === "\n" ? "\u21b5" : PLAIN.test(char) ? char : `[U+${code()}]`;
    if (drawn.length + next.length > NAME_CHARACTERS) return `${drawn}\u2026`;
    drawn += next;
  }
  return drawn;
}

/** The fields of a permission that its one line leaves out: all but the one `toolSubject` draws and those that change nothing of it. */
function leftOut(plan: string | undefined, fields: Readonly<Record<string, unknown>>): string[] {
  // A plan stands in place of the input, which the card does not draw either.
  if (plan !== undefined) return ["plan"];
  const unsaid =
    typeof fields.command === "string"
      ? ["command", "description", "timeout"]
      : typeof fields.file_path === "string"
        ? ["file_path", "offset", "limit"]
        : [];
  return Object.keys(fields).filter((key) => !unsaid.includes(key));
}

function noticeOf(
  owner: Extract<OwnerRequest, { is: "permission" }>,
  fields: Readonly<Record<string, unknown>>,
  title: string,
): Notice | undefined {
  const names = leftOut(owner.plan, fields);
  const bypass = title.endsWith(THEN_BYPASS) ? "then bypass" : undefined;
  if (names.length === 0) return bypass === undefined ? undefined : { fixed: bypass };
  const count = `+${names.length} more`;
  const named = names.slice(0, NAMES).map(fieldName);
  if (names.length > NAMES) named.push("\u2026");
  return { fixed: bypass ? `${bypass} \u00b7 ${count}` : count, names: named.join(", ") };
}

/** A permission's tool, what it touches and what of it is not drawn, a command, a question's first text in curly quotes; any other request has none. `title` is the bot's title of the request. */
export function requestDetail(
  owner: OwnerRequest,
  folder: string | undefined,
  title: string,
): Detail | undefined {
  if (owner.is === "permission") {
    const tool = shown(owner.toolName);
    const subject = toolSubject(owner.input, folder);
    const fields = parseObject(owner.input) ?? {};
    const found = noticeOf(owner, fields, title);
    const notice = found && { notice: found };
    if (subject === undefined) return { text: tool, monospaced: false, ...notice };
    const text = typeof fields.command === "string" ? commandLine(subject) : oneLine(subject);
    return { lead: tool, text, monospaced: true, ...notice };
  }
  if (owner.is === "shell") return { text: commandLine(owner.command), monospaced: true };
  const first = owner.is === "question" ? owner.questions[0] : undefined;
  return first && { text: `\u201c${shownLine(first.text)}\u201d`, monospaced: false };
}

/** The newest line that runs, among those `among` takes. */
export const runningLine = (
  thread: Thread,
  among: (line: WorkLine) => boolean = () => true,
): WorkLine | undefined =>
  openLines(thread).findLast((open) => among(open) && lineState(thread, open).is === "running");

/** What the newest running call does, as the thread's own line draws it; none while no call runs: the turn is the bot thinking. */
export function runningDetail(thread: Thread, folder: string | undefined): Detail | undefined {
  const line = runningLine(thread);
  if (!line) return undefined;
  const form = lines.lineForm(line.fields);
  const { verb, subject } = lines.shownTitle(line.fields, form, folder);
  const code = subject === undefined ? "" : oneLine(subject);
  // A typed agent's subject is the task it was given, prose; any other call's is a path or a command.
  if (code) return { ...(verb && { lead: verb }), text: code, monospaced: form !== "agent-asked" };
  const words = [verb, lines.headWords(line.fields, form)].filter(Boolean).join(" \u00b7 ");
  return words ? { text: oneLine(words), monospaced: false } : undefined;
}

/** The most Characters of a reply a row holds, more than one line shows. */
const REPLY_CHARACTERS = 240;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Once for each segment of an answer: a board is built again at every delivery.
const said = memo((answer: AnswerGroup): Detail | undefined => {
  const words = preview(answer.markdown);
  if (words === undefined) return undefined;
  let end = words.length;
  let count = 0;
  for (const { index } of GRAPHEMES.segment(words)) {
    if (count++ < REPLY_CHARACTERS) continue;
    end = index;
    break;
  }
  return { text: shownInProse(words.slice(0, end)), monospaced: false };
});

/** The start of the newest text the bot wrote that has a word. */
function lastReply(thread: Thread): Detail | undefined {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i];
    const detail = item?.item === "answer" ? said(item) : undefined;
    if (detail) return detail;
  }
  return undefined;
}

/** The words of why a removal stopped or refused the prompt `prompt`, which stand where the last reply would. */
function stoppedDetail(thread: Thread, prompt: Message | undefined): Detail | undefined {
  const text = prompt && whyStopped(thread, prompt.key);
  return text ? { text, monospaced: false } : undefined;
}

/** The starts held for the prompts `among` takes. */
const startsOf = (
  thread: Thread,
  among: (key: string, status: PromptStatus) => boolean,
): number[] =>
  [...thread.prompts].flatMap(([key, status]) =>
    among(key, status) ? (thread.started.get(key) ?? []) : [],
  );

/** The oldest of `starts`, which holds one at least. */
const oldest = (starts: readonly number[]): number => starts.reduce((a, b) => Math.min(a, b));

/** When the newest scheduled run's line was written, if the thread has one. */
const newestRun = (thread: Thread): number | undefined =>
  thread.items.findLast(
    (item): item is Message => item.item === "message" && isRunLine(thread, item),
  )?.time;

/** The start of a count from `first`: a scheduled run's line newer than it starts the count again. */
const sinceRun = (thread: Thread, first: number): number =>
  Math.max(first, newestRun(thread) ?? first);

/**
 * When the turn that runs began, for the desktop's status row: the oldest start among the prompts that run, so that a prompt waiting
 * behind it does not restart the count and one whose turn ended, its task still running, does not stretch it; a newer scheduled run
 * starts it again, as below. A scheduled run has no prompt: while none runs, its line is the start when it is newer than every
 * prompt's start, answered or cut, else there is none.
 */
export function runningTurnStart(thread: Thread): number | undefined {
  const running = startsOf(thread, (_, status) => status === "running");
  if (running.length > 0) return sinceRun(thread, oldest(running));
  const run = newestRun(thread);
  return run !== undefined && [...thread.started.values()].every((start) => run > start)
    ? run
    : undefined;
}

/**
 * When the work a running row shows began: the oldest start among the prompts whose turn runs and the prompts an open call names, so a
 * call after the turn's end, a word typed meanwhile or a prompt sent meanwhile never restarts it; a scheduled run's line newer than
 * that starts it again. A call that names no prompt, with no start held, counts from its own start.
 */
function turnStart(thread: Thread): number | undefined {
  const calls = openLines(thread).flatMap((line) => {
    const state = lineState(thread, line);
    return state.is === "running" ? [{ line, since: state.since }] : [];
  });
  const named = new Set(calls.flatMap(({ line }) => (line.prompt ? [refKey(line.prompt)] : [])));
  const turns = startsOf(thread, (key, status) => status === "running" || named.has(key));
  // A call that names no prompt, or one whose start is not held, counts from its own start.
  const own = calls.flatMap(({ line, since }) =>
    line.prompt && thread.started.has(refKey(line.prompt)) ? [] : (since ?? []),
  );
  const starts = [...turns, ...own];
  if (starts.length === 0) return undefined;
  const first = oldest(starts);
  return turns.length === 0 ? first : sinceRun(thread, first);
}

function read(thread: Thread, folder: string | undefined): Session | undefined {
  const { root, bot } = thread;
  if (!root || bot === undefined) return undefined;
  const at = thread.lastReply ?? root.time;
  // Neither a title of its own nor a word in its opening message, as a session started by an image alone.
  const base = { title: sessionName(thread), bot, at };
  const detailed = (detail: Detail | undefined) => detail && { detail };
  const state = threadState(thread);
  if (state === "waiting") {
    // The oldest open request: items are in position order.
    const request = thread.items.find(
      (item): item is Message =>
        item.item === "message" && thread.requests.get(item.key)?.is === "open",
    );
    const owner = request && ownerRequest(request);
    const title = request?.body.is === "request" ? request.body.title : "";
    return {
      ...base,
      group: "waiting",
      chip: chipOf(owner),
      time: { is: "waited", at: request?.time ?? at },
      ...(request && { request }),
      ...(owner && { owner, ...detailed(requestDetail(owner, folder, title)) }),
    };
  }
  if (state === "running") {
    const since = turnStart(thread);
    return {
      ...base,
      group: "running",
      chip: "Running",
      time: { is: "turn", ...(since !== undefined && { since }) },
      ...detailed(runningDetail(thread, folder)),
    };
  }
  // A prompt to another bot says nothing of this session's work.
  const prompt = newestPrompt(thread, thread.bot);
  const status = prompt && thread.prompts.get(prompt.key);
  if (prompt && status === "sent")
    return { ...base, group: "running", chip: "Queued", time: { is: "waited", at: prompt.time } };
  return {
    ...base,
    group: thread.state === "unknown" ? "active" : (thread.state ?? "active"),
    chip: status === "cut" ? "Interrupted" : status === "not-read" ? "Not run" : "Ended",
    time: { is: "ended", at },
    ...detailed(stoppedDetail(thread, prompt) ?? lastReply(thread)),
  };
}

/** A running session as its row says it while its bot is offline: nothing of what ran or for how long. */
export function offlineSession(session: Session): Session {
  const { detail: _, ...rest } = session;
  return { ...rest, chip: "Bot offline", time: { is: "turn" } };
}

const kept = new WeakMap<Thread, { folder: string | undefined; session: Session | undefined }>();

/** What the row of `thread` says, none while its opening message is not held. The same value while the thread and the bot's folder are. */
export function sessionOf(thread: Thread, channel: Channel): Session | undefined {
  const folder = boundFolder(channel, thread.bot);
  let held = kept.get(thread);
  if (!held || held.folder !== folder) {
    held = { folder, session: read(thread, folder) };
    kept.set(thread, held);
  }
  return held.session;
}
