/**
 * A row of the sessions board (sessions board design 3): a session's title, its state chip, the detail
 * of its second line and its time. Pure over the reading model; which buttons a row offers is the view's, which reads the request. What an
 * agent or a bot wrote comes out marked.
 */
import type { WorkState } from "../../../../src/protocol/fields.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { memo, openLines, ownerRequest } from "../../shared/reading/derived.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { type Message, refOf } from "../../shared/reading/message.ts";
import {
  elapsed,
  endedWords,
  type Region,
  shownTitle,
  waited,
} from "../../shared/reading/naming.ts";
import type { OwnerRequest } from "../../shared/reading/owner-request.ts";
import {
  type AnswerGroup,
  awaitsBot,
  lineState,
  newestPrompt,
  type Thread,
  threadState,
} from "../../shared/reading/thread.ts";
import * as lines from "../../shared/rows/line.ts";
import { shownLine, toolSubject } from "../cards/text.ts";
import { preview } from "./preview.ts";

/** The run first: a session that waits or runs, whatever its thread's state; one that does neither is in the group of that state. */
export type Group = "waiting" | "running" | WorkState;

/** A session at rest, in one of the three state groups: no buttons on its row, and the unread dot. */
export const isAtRest = (group: Group): boolean => group !== "waiting" && group !== "running";

/** The words of a row's state. `Waiting for you` is a request this device cannot read, which still waits for the owner. */
export type Chip =
  | "Needs approval"
  | "Asked you"
  | "Needs setup"
  | "Asks to send"
  | "Asks to take over"
  | "Waiting for you"
  | "Running"
  | "Bot offline"
  | "Queued"
  | "Ended"
  | "Interrupted"
  | "Not run";

/** Whether the row draws the chip as a pill: only a state that adds to what its group and its icon say. */
export const isPill = (chip: Chip): boolean =>
  chip !== "Running" && chip !== "Ended" && chip !== "Waiting for you";

/** The detail of a row's second line: `lead` in the line's own font, then `text`, in monospace when `monospaced`. */
export interface Detail {
  readonly lead?: string;
  readonly text: string;
  readonly monospaced: boolean;
}

/** The turn's start (none when nothing says when it began), since when it has waited, or when it ended. */
export type RowTime =
  | { readonly is: "turn"; readonly since?: number }
  | { readonly is: "waited" | "ended"; readonly at: number };

/** The words of a row's time at `now`; none for a turn with no start. */
export function timeWords(time: RowTime, now: number, region?: Region): string | undefined {
  if (time.is === "turn") return time.since === undefined ? undefined : elapsed(now - time.since);
  return time.is === "waited" ? waited(time.at, now) : endedWords(time.at, now, region);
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
const oneLine = (text: string): string => shownLine(text.replace(BREAK, " \u21b5 "));

/** The chip of a waiting session by what its request asks. */
export function chipOf(owner: OwnerRequest | undefined): Chip {
  switch (owner?.is) {
    case "permission":
    case "shell":
      return "Needs approval";
    case "question":
      return "Asked you";
    case "setup":
      return "Needs setup";
    case "hold":
      return "Asks to send";
    case "terminal":
      return "Asks to take over";
    default:
      return "Waiting for you";
  }
}

/** A permission's tool and what it touches, a command, a question's first text in curly quotes; any other request has none. */
export function requestDetail(owner: OwnerRequest, folder: string | undefined): Detail | undefined {
  if (owner.is === "permission") {
    const tool = shown(owner.toolName);
    const subject = toolSubject(owner.input, folder);
    return subject === undefined
      ? { text: tool, monospaced: false }
      : { lead: tool, text: oneLine(subject), monospaced: true };
  }
  if (owner.is === "shell") return { text: oneLine(owner.command), monospaced: true };
  const first = owner.is === "question" ? owner.questions[0] : undefined;
  return first && { text: `\u201c${shownLine(first.text)}\u201d`, monospaced: false };
}

/** What the newest running call does, as the thread's own line draws it; none while no call runs: the turn is the bot thinking. */
function runningDetail(thread: Thread, folder: string | undefined): Detail | undefined {
  const line = openLines(thread).findLast((open) => lineState(thread, open).is === "running");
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

/** The start of the newest running prompt's turn, else of the oldest running call. */
function turnStart(thread: Thread): number | undefined {
  const turns = [...thread.prompts].flatMap(([key, status]) =>
    status === "running" ? (thread.started.get(key) ?? []) : [],
  );
  if (turns.length > 0) return turns.reduce((a, b) => Math.max(a, b));
  const calls = openLines(thread).flatMap((line) => {
    const state = lineState(thread, line);
    return state.is === "running" ? (state.since ?? []) : [];
  });
  return calls.length > 0 ? calls.reduce((a, b) => Math.min(a, b)) : undefined;
}

function read(thread: Thread, folder: string | undefined): Session | undefined {
  const { root, bot } = thread;
  if (!root || bot === undefined) return undefined;
  const at = thread.lastReply ?? root.time;
  const base = { title: shownTitle(thread), bot, at };
  const detailed = (detail: Detail | undefined) => detail && { detail };
  const state = threadState(thread);
  if (state === "waiting") {
    // The oldest open request: items are in position order.
    const request = thread.items.find(
      (item): item is Message =>
        item.item === "message" && thread.requests.get(item.key)?.is === "open",
    );
    const owner = request && ownerRequest(request);
    return {
      ...base,
      group: "waiting",
      chip: chipOf(owner),
      time: { is: "waited", at: request?.time ?? at },
      ...(request && { request }),
      ...(owner && { owner, ...detailed(requestDetail(owner, folder)) }),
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
  const prompt = newestPrompt(thread);
  const status = prompt && thread.prompts.get(prompt.key);
  // Sent and not taken, by the thread's own rule: a root held without its answer (a page below it) or a word the bot answered in the
  // thread stays sent, and the bot's sign after it says it was taken.
  if (prompt && status === "sent" && awaitsBot(thread, refOf(prompt)))
    return { ...base, group: "running", chip: "Queued", time: { is: "waited", at: prompt.time } };
  return {
    ...base,
    group: thread.state === "unknown" ? "active" : (thread.state ?? "active"),
    chip: status === "cut" ? "Interrupted" : status === "not-read" ? "Not run" : "Ended",
    time: { is: "ended", at },
    ...detailed(lastReply(thread)),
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
  const folder = thread.bot === undefined ? undefined : channel.bound.get(thread.bot)?.bind.folder;
  let held = kept.get(thread);
  if (!held || held.folder !== folder) {
    held = { folder, session: read(thread, folder) };
    kept.set(thread, held);
  }
  return held.session;
}
