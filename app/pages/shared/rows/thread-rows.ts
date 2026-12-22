/**
 * The rows a thread and the answer under a typed word draw: the thread's entries
 * with their heads, the finished calls folded and the preview bodies cut in rows. Read off the thread's ordered items, never off a map's
 * order, so that a thread read again gives the same rows.
 */
import { entries } from "../reading/derived.ts";
import { refKey } from "../reading/ids.ts";
import { type FileInfo, foldSentence, type LineFold, type Message } from "../reading/message.ts";
import { worked } from "../reading/naming.ts";
import {
  type AnswerGroup,
  isRunLine,
  isTurnEnd,
  sentAnyway,
  type Thread,
  type WorkLine,
  whyStopped,
} from "../reading/thread.ts";
import { type Head, joins } from "./grouping.ts";
import { callKey, rowsDrawn } from "./line.ts";

// MARK: a fold

/** A run of consecutive finished calls of one reply, drawn as one line (#27): the calls it holds, in order. */
export interface CallFold {
  readonly lines: readonly WorkLine[];
}

/**
 * Whether `line` folds: a finished call of a tool that declares words, which is no task, agent, card of words or preview, has no failed
 * hook under it and returned no image. Any other keeps a row of its own.
 */
const folds = ({ fields }: WorkLine, images: readonly FileInfo[] | undefined): boolean =>
  fields.status === "complete" &&
  fields.fold !== undefined &&
  !fields.task &&
  fields.agent === undefined &&
  !fields.message &&
  !fields.preview &&
  !fields.hookFailures &&
  !images?.length;

/**
 * The calls' words by the groups the tools declare, in order of first appearance: each group's sentence filled with its count, joined with
 * `, `, the first as written and the rest from a lowercase letter, as the terminal writes it (`Read 2 files, ran 3 shell commands`).
 */
export function foldWords({ lines }: CallFold): string {
  const groups: { fold: LineFold; count: number }[] = [];
  for (const { fields } of lines) {
    const { fold } = fields;
    if (!fold) continue;
    const group = groups.find((g) => g.fold.one === fold.one && g.fold.many === fold.many);
    if (group) group.count++;
    else groups.push({ fold, count: 1 });
  }
  return groups
    .map(({ fold, count }, i) => {
      const said = foldSentence(fold, count);
      const [first = ""] = said;
      return i === 0 ? said : first.toLowerCase() + said.slice(first.length);
    })
    .join(", ");
}

/** The id of the row a line's head is drawn in. */
export const rowId = (line: WorkLine): string => `l${line.position}`;

// The owner's open state is kept by every line of the run: its first line changes when an earlier call of it finishes after a later one, and a
// call in the middle that finishes joins two runs.
/** Whether the owner has the fold open: any line of the run is in `opened`. */
export const isFoldOpen = ({ lines }: CallFold, opened: ReadonlySet<string>): boolean =>
  lines.some((line) => opened.has(rowId(line)));

/** `opened` after a click on the fold: all of the run's ids out if it was open, all in if it was closed. */
export function toggleFold(fold: CallFold, opened: ReadonlySet<string>): ReadonlySet<string> {
  const next = new Set(opened);
  const open = isFoldOpen(fold, opened);
  for (const line of fold.lines) {
    if (open) next.delete(rowId(line));
    else next.add(rowId(line));
  }
  return next;
}

// MARK: the rows

export type RowContent =
  | { readonly is: "message"; readonly message: Message }
  | { readonly is: "unreadable"; readonly count: number; readonly first: Message }
  | { readonly is: "segment"; readonly answer: AnswerGroup }
  | { readonly is: "line"; readonly line: WorkLine }
  | { readonly is: "fold"; readonly fold: CallFold }
  /** The length of the turn that ended here, on a line of its own (the thread column's, as the terminal writes it). */
  | { readonly is: "worked"; readonly duration: string }
  /** The `index`th row of the body of the line's preview. */
  | { readonly is: "body"; readonly line: WorkLine; readonly index: number };

/**
 * How far under the row above a row stands: `call` for a call or a fold with no head of its own, and for a headless or joined row under one;
 * else `group` (a row that joins, or a turn's length), `message` (a head) or `card` (a row with no head).
 */
export type RowGap = "call" | "group" | "message" | "card";

export interface ThreadRow {
  readonly id: string;
  readonly content: RowContent;
  /** The time its day word goes by; none for a row that continues an entry. */
  readonly time?: number;
  /** Who wrote it and when, for a message, an answer or a call that opens the bot's reply. */
  readonly head?: Head;
  /** It stands under the head above, with nothing drawn between but the bot's own calls, cards and system events: no avatar, name or time. */
  readonly joins: boolean;
  /** It draws a head of its own. An answer's later segment has none. */
  readonly showsHead: boolean;
  /** The length of the work the turn took, which the time of the head that opens the bot's reply carries; none when `lengthLine` is given. */
  readonly duration?: string;
  readonly gap: RowGap;
}

/**
 * The rows of `thread`, in order: a line with a diff or a body of code is its head then its body rows. A bot's reply has one head, over the
 * first thing it draws. A work's end is no row: its length goes to the head of the bot's reply of that turn, or, with `lengthLine`, to a row of
 * its own at the work's end, which a turn whose head is no row (a person's message inside it) has all the same. `isSystem` says a message is
 * the daemon's own line; `isOpen` whether a block is open by its key (`callKey`).
 */
export function buildRows(
  thread: Thread,
  isSystem: (message: Message) => boolean,
  isOpen: (key: string) => boolean,
  lengthLine = false,
): readonly ThreadRow[] {
  const rows: (ThreadRow & { duration?: string })[] = [];
  // The head the next row may join: the last one drawn, which a call, a card or a system event of the bot's reply leaves in place, so that a
  // reply has one head (#166), and which any other headless row drops; and the bot's last head since the previous work's end.
  let above: Head | undefined;
  let turnHead: number | undefined;
  // Whether the row before is a call's, a fold's or a preview's body.
  let afterCall = false;
  const add = (id: string, content: RowContent, time?: number, head?: Head): void => {
    const joined = head !== undefined && joins(above, head);
    const showsHead =
      !(content.is === "segment" && content.answer.continues) && head !== undefined && !joined;
    const isCall = content.is === "line" || content.is === "fold";
    const gap: RowGap =
      content.is === "worked"
        ? "group"
        : (isCall && !showsHead) || ((joined || !head) && afterCall)
          ? "call"
          : joined
            ? "group"
            : head
              ? "message"
              : "card";
    rows.push({
      id,
      content,
      joins: joined,
      showsHead,
      gap,
      ...(time !== undefined && { time }),
      ...(head && { head }),
    });
    afterCall = isCall || content.is === "body";
    if (head || above?.author !== thread.bot) above = head;
    // A person's words close the turn the bot's last head opened: a length after them is the next turn's.
    if (head && head.author !== thread.bot) turnHead = undefined;
    else if (showsHead && head?.author === thread.bot) turnHead = rows.length - 1;
  };
  // A call that opens the bot's reply carries the bot's head, so that it does not read as part of the prompt above (#136).
  const headOf = (line: WorkLine): Head | undefined =>
    turnHead === undefined && line.ref.device === thread.bot
      ? { author: line.ref.device, time: line.time }
      : undefined;
  // The next answer of the bot opens a head; a person's message under the person's own stays grouped.
  const endTurn = (): void => {
    if (above?.author === thread.bot) above = undefined;
    turnHead = undefined;
  };
  // The finished calls in a row: one fold, put where they end.
  let run: WorkLine[] = [];
  const flush = (): void => {
    const [first] = run;
    if (!first) return;
    add(rowId(first), { is: "fold", fold: { lines: run } }, first.time, headOf(first));
    run = [];
  };
  for (const entry of entries(thread)) {
    // A card of a message sent anyway is as if it had never been there: it breaks no fold and no head (#575).
    if (entry.is === "item" && entry.item.item === "message" && sentAnyway(thread, entry.item))
      continue;
    if (
      entry.is === "item" &&
      entry.item.item === "line" &&
      folds(entry.item, thread.images.get(refKey(entry.item.ref)))
    ) {
      run.push(entry.item);
      continue;
    }
    flush();
    if (entry.is === "unreadable") {
      const { count, first } = entry;
      const head = count === 1 ? { author: first.sender, time: first.time } : undefined;
      add(`u${first.position}`, { is: "unreadable", count, first }, first.time, head);
      // A counted group is drawn between the bot's texts: the next one is not the first one's continuation across other messages.
      if (count > 1) above = undefined;
      continue;
    }
    const { item } = entry;
    if (item.item === "message") {
      if (isTurnEnd(thread, item)) {
        const duration =
          item.sessionText?.is === "turn-end" ? item.sessionText.duration : undefined;
        if (lengthLine) {
          if (duration !== undefined) add(`w${item.position}`, { is: "worked", duration });
        } else {
          const row = turnHead === undefined ? undefined : rows[turnHead];
          if (row && duration !== undefined) row.duration = duration;
        }
        endTurn();
        continue;
      }
      // A scheduled run opens a turn, as a work's end closes one: a stopped turn writes no turn-end message.
      const isRun = isRunLine(thread, item);
      if (isRun) endTurn();
      const headless = isRun || isSystem(item) || item.body.is === "request";
      const head = headless ? undefined : { author: item.sender, time: item.time };
      add(`m${item.position}`, { is: "message", message: item }, item.time, head);
    } else if (item.item === "answer") {
      const head = { author: item.ref.device, time: item.time };
      add(`a${item.position}`, { is: "segment", answer: item }, item.time, head);
    } else {
      add(rowId(item), { is: "line", line: item }, item.time, headOf(item));
      const { preview } = item.fields;
      if (!preview || preview.record) continue;
      const drawn = rowsDrawn(preview, isOpen(callKey(item)));
      for (let index = 0; index < drawn; index++)
        add(`${rowId(item)}.${index}`, { is: "body", line: item, index });
    }
  }
  flush();
  return rows;
}

// MARK: under a typed word

/** What stands under a prompt that opened no session: the thread's rows, then the turn's length, then what became of the prompt. */
export interface Answered {
  /** Every message of them draws its own head: this list reads neither `joins` nor `showsHead`. */
  readonly rows: readonly ThreadRow[];
  /** The length on a line of its own, when the row that carries it draws no head here (a call, a fold, an answer's segment). */
  readonly worked?: string;
  readonly state?: "Interrupted" | "Not run";
  /** The sentence that says why a removal stopped or refused the prompt, which the draw puts in place of `state`. */
  readonly reason?: string;
}

/** `thread`'s answer to the word `prompt`, its key. The channel draws a bot's notice here as any text: no row is a system event. */
export function answered(
  thread: Thread,
  prompt: string,
  isOpen: (key: string) => boolean,
): Answered {
  const rows = buildRows(thread, () => false, isOpen);
  const timed = rows.findLast((row) => row.duration !== undefined);
  const beside = timed?.content.is === "message" || timed?.content.is === "unreadable";
  // A cut after a sign of a word is an interruption; a not-read, the only way to settle as never run, is a prompt the bot never ran.
  const status = thread.prompts.get(prompt);
  const state = status === "cut" ? "Interrupted" : status === "not-read" ? "Not run" : undefined;
  const reason = whyStopped(thread, prompt);
  return {
    rows,
    ...(!beside && timed?.duration !== undefined && { worked: worked(timed.duration, true) }),
    ...(state && { state }),
    ...(reason && { reason }),
  };
}
