/**
 * A row of the sessions board (sessions board design 3): a session's title, its state chip, the detail
 * and its time. Pure over the reading model; which buttons a row offers is the view's, which reads the request. What an
 * agent or a bot wrote comes out marked.
 */
import { shownInProse } from "../../../../src/notification/marks.ts";
import type { OwnerRequest } from "../../../../src/notification/owner-request.ts";
import {
  type Chip,
  chipOf,
  type Detail,
  oneLine,
  requestDetail,
} from "../../../../src/notification/request-detail.ts";
import type { WorkState } from "../../../../src/protocol/words.ts";
import { elapsed } from "../../../../src/text.ts";
import type { Work } from "../../../host-interface.ts";
import { boundFolder, type Channel } from "../../shared/reading/channel.ts";
import { memo, openLines, ownerRequest } from "../../shared/reading/derived.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { refKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import { endedWords, type Region, sessionName } from "../../shared/reading/naming.ts";
import {
  type AnswerGroup,
  interrupted,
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
import { preview } from "./preview.ts";

/** The run first: a session that waits or runs, whatever its thread's state; one that does neither is in the group of that state. */
export type Group = "waiting" | "running" | WorkState;

/** A session at rest, in one of the four state groups: no buttons on its row, and the unread dot. */
export const isAtRest = (group: Group): group is WorkState =>
  group !== "waiting" && group !== "running";

/** The arc of a running session by its chip: it turns while it works, and stands still while it only waits to start or its bot is offline. */
export const workOf = (chip: Chip): Work => (chip === "Running" ? "running" : "still");

/** Whether the row draws the chip as a pill: only a state that adds to what its group and its icon say. */
export const isPill = (chip: Chip): boolean =>
  chip !== "Running" && chip !== "Ended" && chip !== "Waiting for you";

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
    // A prompt whose bot was removed has ended, and no run cut it.
    chip:
      status === "not-read"
        ? "Not run"
        : interrupted(thread, prompt?.key ?? "")
          ? "Interrupted"
          : "Ended",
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
