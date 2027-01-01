/**
 * The rows a thread and the answer under a typed word draw: the thread's entries
 * with their heads, the finished steps folded and the preview bodies cut in rows. Read off the thread's ordered items, never off a map's
 * order, so that a thread read again gives the same rows.
 */
import { entries } from "../reading/derived.ts";
import { type Ref, refKey } from "../reading/ids.ts";
import { foldSentence, type LineFold, type LineKind, type Message } from "../reading/message.ts";
import { worked } from "../reading/naming.ts";
import {
  type AnswerGroup,
  interrupted,
  isRunLine,
  isTurnEnd,
  sentAnyway,
  type Thread,
  type WorkLine,
  whyStopped,
} from "../reading/thread.ts";
import { type Head, joins } from "./grouping.ts";
import { callKey, isStop, rowsDrawn } from "./line.ts";

// MARK: a fold

/** A stretch between two texts, drawn as one line (#27, #608): the finished steps it holds, in order. */
export interface CallFold {
  readonly lines: readonly WorkLine[];
}

/**
 * Whether `line` is a step of a stretch: closed, with words to be counted by (every finished call has them, and the
 * daemon's own notices). Any other keeps a row of its own. A step's images and failed hooks stand under it while the fold is open.
 */
const folds = ({ fields }: WorkLine): boolean =>
  (fields.status === "complete" || fields.status === "error") && fields.fold !== undefined;

/** How many hooks failed under the steps of the stretch, those the bot left out included: a closed fold says it. */
export const hookFailedCount = ({ lines }: CallFold): number =>
  lines
    .flatMap(({ fields }) => fields.hookFailures ?? [])
    .reduce((sum, { count }) => sum + count, 0);

/**
 * How many steps of the stretch failed. A call the owner denied or stopped is none, and nor is an agent's launch line, whose end step
 * says how the agent ended: unless the list has no end steps (`noEndSteps`, a subagent's record).
 */
export const failedCount = ({ lines }: CallFold, noEndSteps = false): number =>
  lines.filter(
    ({ fields }) =>
      fields.status === "error" &&
      (noEndSteps || fields.agent === undefined) &&
      !fields.denied &&
      !isStop(fields.output),
  ).length;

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

/** The kinds the fold holds, each once, in order of first appearance; `undefined` is a step of no kind, which draws the wrench. */
export const foldKinds = ({ lines }: CallFold): (LineKind | undefined)[] => [
  ...new Set(lines.map((line) => line.fields.kind)),
];

/** The id of the row a line's head is drawn in. */
export const rowId = (line: WorkLine): string => `l${line.position}`;

// The owner's open state is kept by every line of the run: its first line changes when an earlier call of it finishes after a later one, and a
// call in the middle that finishes joins two runs. A step the owner opened is kept by its line's reference (`callKey`), which an edit keeps,
// and holds its fold open: a running step he reads does not vanish into a closed fold when it ends.
/** Whether the owner has the step open. */
export const isStepOpen = (line: WorkLine, opened: ReadonlySet<string>): boolean =>
  opened.has(callKey(line));

/**
 * `opened` after a click on the step's row. `folded` says the row is one of an open fold's: closing the step leaves that fold open, also
 * when the step alone held it.
 */
export function toggleStep(
  line: WorkLine,
  opened: ReadonlySet<string>,
  folded?: boolean,
): ReadonlySet<string> {
  const next = new Set(opened);
  if (!next.delete(callKey(line))) next.add(callKey(line));
  else if (folded) next.add(rowId(line));
  return next;
}

/** Whether the owner has the fold open: any line of the run is in `opened`, or a step of it. */
export const isFoldOpen = ({ lines }: CallFold, opened: ReadonlySet<string>): boolean =>
  lines.some((line) => opened.has(rowId(line)) || isStepOpen(line, opened));

/** `opened` after a click on the fold: all of the run's ids out if it was open, its steps' too, or all in if it was closed. */
export function toggleFold(fold: CallFold, opened: ReadonlySet<string>): ReadonlySet<string> {
  const next = new Set(opened);
  const open = isFoldOpen(fold, opened);
  for (const line of fold.lines) {
    if (open) {
      next.delete(rowId(line));
      next.delete(callKey(line));
    } else next.add(rowId(line));
  }
  return next;
}

/** The `id` of the element of a step's head, under the list's `ids`; none for any other row. */
export const stepElementId = (ids: string, content: RowContent): string | undefined =>
  content.is === "line" && content.step ? `${ids}${rowId(content.line)}` : undefined;

/** The `id` a fold's `aria-controls` names: that of its first step's head. */
export const foldControls = (ids: string, { lines: [first] }: CallFold): string =>
  first ? `${ids}${rowId(first)}` : "";

// MARK: the rows

export type RowContent =
  | { readonly is: "message"; readonly message: Message }
  | { readonly is: "unreadable"; readonly count: number; readonly first: Message }
  | { readonly is: "segment"; readonly answer: AnswerGroup }
  /** A line's head; `step` says it is one of an open fold's. */
  | { readonly is: "line"; readonly line: WorkLine; readonly step?: true }
  | { readonly is: "fold"; readonly fold: CallFold }
  /** The length of the turn that ended here, on a line of its own (the thread column's, as the terminal writes it). */
  | { readonly is: "worked"; readonly duration: string }
  /** The `index`th row of the body of the line's preview. */
  | { readonly is: "body"; readonly line: WorkLine; readonly index: number; readonly step?: true };

/**
 * How far under the row above a row stands: `step` for a row of an open fold; `call` for a call or a fold with no head of its own, and for
 * a headless or joined row under one; else `group` (a row that joins, or a turn's length), `message` (a head) or `card` (a row with no head).
 */
export type RowGap = "step" | "call" | "group" | "message" | "card";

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
  /** It stands in the bot's turn: the column under the bot's avatar draws its line through it. */
  readonly turn?: true;
  readonly gap: RowGap;
}

/**
 * The rows of `thread`, in order: a line with a diff or a body of code is its head then its body rows. A bot's reply has one head, over the
 * first thing it draws. A work's end is no row: its length goes to the head of the bot's reply of that turn, or, with `lengthLine`, to a row of
 * its own at the work's end, which a turn whose head is no row (a person's message inside it) has all the same. `isSystem` says a message is
 * the daemon's own line; `isOpen` whether a block is open by its key (`callKey`); `opened` the folds and the steps the owner has open
 * (`toggleFold`, `toggleStep`): an open fold's lines follow their summary as rows of their own, and an open step's preview its head.
 */
export function buildRows(
  thread: Thread,
  isSystem: (message: Message) => boolean,
  isOpen: (key: string) => boolean,
  lengthLine = false,
  opened: ReadonlySet<string> = new Set(),
): readonly ThreadRow[] {
  const rows: (ThreadRow & { duration?: string })[] = [];
  // The head the next row may join: the last one drawn, which a call, a card or a system event of the bot's reply leaves in place, so that a
  // reply has one head (#166), and which any other headless row drops; and the bot's last head since the previous work's end.
  let above: Head | undefined;
  let turnHead: number | undefined;
  // Whether the rows stand in the bot's turn: from a head of the bot's to the turn's end or to someone else's head. A row with no head
  // keeps what the one above has.
  let inTurn = false;
  // Whether the row before is a call's, a fold's or a preview's body.
  let afterCall = false;
  const add = (id: string, content: RowContent, time?: number, head?: Head): void => {
    const joined = head !== undefined && joins(above, head);
    const showsHead =
      !(content.is === "segment" && content.answer.continues) && head !== undefined && !joined;
    const isCall = content.is === "line" || content.is === "fold";
    const step = (content.is === "line" || content.is === "body") && content.step;
    const gap: RowGap = step
      ? "step"
      : content.is === "worked"
        ? "group"
        : (isCall && !showsHead) || ((joined || !head) && afterCall)
          ? "call"
          : joined
            ? "group"
            : head
              ? "message"
              : "card";
    if (head) inTurn = head.author === thread.bot;
    rows.push({
      id,
      content,
      joins: joined,
      showsHead,
      gap,
      ...(time !== undefined && { time }),
      ...(head && { head }),
      ...(inTurn && { turn: true as const }),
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
    inTurn = false;
  };
  // The rows of the body of a line's preview, under the head of a step the owner opened.
  const addBody = (line: WorkLine, step?: true): void => {
    const { preview } = line.fields;
    if (!preview || preview.record || !isStepOpen(line, opened)) return;
    const drawn = rowsDrawn(preview, isOpen(callKey(line)));
    for (let index = 0; index < drawn; index++)
      add(`${rowId(line)}.${index}`, { is: "body", line, index, ...(step && { step }) });
  };
  // The places the segments drawn so far stand at.
  const placed = new Set<number>();
  // The finished steps in a row: one fold, put where they end, and its lines under it while it is open.
  let run: WorkLine[] = [];
  const flush = (): void => {
    const [first] = run;
    if (!first) return;
    const fold = { lines: run };
    add(`f${first.position}`, { is: "fold", fold }, first.time, headOf(first));
    if (isFoldOpen(fold, opened))
      for (const line of run) {
        add(rowId(line), { is: "line", line, step: true });
        addBody(line, true);
      }
    run = [];
  };
  for (const entry of entries(thread)) {
    // A card of a message sent anyway is as if it had never been there: it breaks no fold and no head (#575).
    if (entry.is === "item" && entry.item.item === "message" && sentAnyway(thread, entry.item))
      continue;
    if (entry.is === "item" && entry.item.item === "line" && folds(entry.item)) {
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
        const duration = item.body.is === "work-done" ? item.body.duration : undefined;
        if (lengthLine) {
          if (duration !== undefined) add(`w${item.position}`, { is: "worked", duration });
        } else {
          const row = turnHead === undefined ? undefined : rows[turnHead];
          if (row && duration !== undefined) row.duration = duration;
        }
        endTurn();
        continue;
      }
      // A scheduled run opens a turn, as a work's end closes one: a stopped turn writes no work's end.
      const isRun = isRunLine(thread, item);
      if (isRun) endTurn();
      const headless = isRun || isSystem(item) || item.body.is === "request";
      const head = headless ? undefined : { author: item.sender, time: item.time };
      add(`m${item.position}`, { is: "message", message: item }, item.time, head);
    } else if (item.item === "answer") {
      const head = { author: item.ref.device, time: item.time };
      // Texts no piece came for share the closing message's place: the ones after the first are told apart by which text they are.
      const id = placed.has(item.position) ? `a${item.position}.${item.at}` : `a${item.position}`;
      placed.add(item.position);
      add(id, { is: "segment", answer: item }, item.time, head);
    } else {
      add(rowId(item), { is: "line", line: item }, item.time, headOf(item));
      addBody(item);
    }
  }
  flush();
  return rows;
}

// MARK: a refused deletion

/**
 * `Not deleted.` once for each target of a refused deletion (messages design 10), by the id of the row that draws it: the first of
 * `rows` for it. A turn that no prompt opened is deleted by its start, which its segments, lines and requests all name.
 */
export function notDeletedRows(
  thread: Thread,
  rows: readonly ThreadRow[],
  refused: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  if (refused.size === 0) return found;
  const turnOf = (re: Ref | undefined): string | undefined =>
    re && thread.turns.has(refKey(re)) ? refKey(re) : undefined;
  const drawnBy = (content: RowContent): readonly (string | undefined)[] => {
    switch (content.is) {
      case "message":
        return [content.message.key, turnOf(content.message.re)];
      case "unreadable":
        return [content.first.key];
      case "segment":
        return [refKey(content.answer.ref)];
      case "line":
      case "body":
        return [content.line.turn];
      case "fold":
        return content.fold.lines.map((line) => line.turn);
      case "worked":
        return [];
    }
  };
  const said = new Set<string>();
  for (const row of rows)
    for (const target of drawnBy(row.content)) {
      const words = target === undefined || said.has(target) ? undefined : refused.get(target);
      if (words === undefined) continue;
      said.add(target as string);
      found.set(row.id, words);
    }
  return found;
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
  opened?: ReadonlySet<string>,
): Answered {
  const rows = buildRows(thread, () => false, isOpen, false, opened);
  const timed = rows.findLast((row) => row.duration !== undefined);
  const beside = timed?.content.is === "message" || timed?.content.is === "unreadable";
  // A cut after a sign of a word is an interruption; a not-read, the only way to settle as never run, is a prompt the bot never ran.
  const status = thread.prompts.get(prompt);
  const state = interrupted(thread, prompt)
    ? "Interrupted"
    : status === "not-read"
      ? "Not run"
      : undefined;
  const reason = whyStopped(thread, prompt);
  return {
    rows,
    ...(!beside && timed?.duration !== undefined && { worked: worked(timed.duration, true) }),
    ...(state && { state }),
    ...(reason && { reason }),
  };
}
