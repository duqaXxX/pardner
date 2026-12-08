/**
 * A turn's line by its fields (turn work design 2.6 and 2.7; `LineForm`, the rules of `LineRow` and `LineBodyRow` of the Swift app): which form
 * it draws, its words as marked, and what of its output or preview shows. The words the terminal wrote are drawn as they came; the app owns the
 * state's words and an agent's.
 */

import { inlines } from "../markdown/inline-parser.ts";
import { foldedText, foldLabel, isLong, lineCount } from "../markdown/layout.ts";
import { characters, exceedsCharacters, shown, shownInProse } from "../markdown/marks.ts";
import { MOST_CHARACTERS, textOf } from "../markdown/tree.ts";
import { refKey } from "../reading/ids.ts";
import type { LineFields, LinePreview } from "../reading/message.ts";
import { elapsed, runningWords, stateWords } from "../reading/naming.ts";
import type { Item, LineState, WorkLine } from "../reading/thread.ts";
import { titleParts } from "./tool-title.ts";

// MARK: the forms and the head's words

/** Which of the forms a line's fields draw (turn work design 2.6, and C1 3.4 for an agent's). */
export type LineForm = "call" | "message" | "agent-asked" | "agent-replied";

/** The form `fields` draw. */
export const lineForm = (fields: LineFields): LineForm =>
  fields.agent === undefined
    ? fields.message
      ? "message"
      : "call"
    : fields.message
      ? "agent-replied"
      : "agent-asked";

/** The words the app writes in place of the line's title. */
export const formWords = (form: LineForm): string | undefined =>
  form === "agent-asked"
    ? "Asked an agent"
    : form === "agent-replied"
      ? "Agent replied"
      : undefined;

/** The prefix of a timed call's details, the core's line for its command (`previews.commandLine`). */
const COMMAND = "$ ";

/** Whether `subject`, a title's, is the command `details` lists: it begins the command, less the `…` the core cut it with. */
const isCommand = (subject: string, details: string | undefined): boolean =>
  details?.startsWith(COMMAND) === true &&
  details.startsWith(subject.endsWith("…") ? subject.slice(0, -1) : subject, COMMAND.length);

/**
 * A head's title as drawn: the verb is often the agent's own description (all of the title when it holds no `": "`), so it is marked as prose.
 * The subject is marked as code when it is the call's path or its command, else as prose (a search's query, an agent's task).
 */
export function shownTitle(
  fields: LineFields,
  form: LineForm,
  folder: string | undefined,
): { readonly verb: string; readonly subject?: string } {
  const words = formWords(form);
  if (words !== undefined) return { verb: words };
  const { verb, subject, isPath } = titleParts(
    fields.preview?.title ?? fields.title,
    fields.path,
    folder,
  );
  if (subject === undefined) return { verb: shownInProse(verb) };
  const mark = isPath || isCommand(subject, fields.details) ? shown : shownInProse;
  return { verb: shownInProse(verb), subject: mark(subject) };
}

/** `markdown` as the words it reads: emphasis, code and the address of a link or an image dropped. One over the Markdown cap is as written. */
export const plain = (markdown: string): string =>
  exceedsCharacters(markdown, MOST_CHARACTERS)
    ? markdown
    : textOf(inlines(markdown, new Map(), [], false, false, false));

/** The first line of `output` with a letter or a digit in it, which is what a reply's row says of it. */
export function firstSaid(output: string | undefined): string | undefined {
  for (const [line] of output?.matchAll(/[^\n\v\f\r\x85\u2028\u2029]+/g) ?? [])
    if (/[\p{L}\p{N}]/u.test(line)) return line;
  return undefined;
}

/**
 * What follows the title, marked as drawn: an agent's task, or the first line of its reply; else the preview's summary or the details. The
 * command line of a timed call and a preview's summary, which holds the call's path, are code; the rest is prose.
 */
export function headWords(fields: LineFields, form: LineForm): string | undefined {
  if (form === "agent-asked")
    return fields.agent === undefined ? undefined : shownInProse(fields.agent);
  if (form === "agent-replied") {
    const said = firstSaid(fields.output);
    return said === undefined ? undefined : shownInProse(plain(said));
  }
  if (fields.preview) return shown(fields.preview.summary);
  const { details } = fields;
  if (details === undefined) return undefined;
  return details.startsWith(COMMAND) ? shown(details) : shownInProse(details);
}

/** An agent's details (its calls, one to a line) on rows of their own under the head: a call's stay in its head. */
export const agentDetails = (fields: LineFields, form: LineForm): string | undefined =>
  form === "agent-asked" && fields.details !== undefined ? shownInProse(fields.details) : undefined;

/** What a head's tooltip says, so that what is cut is not lost: its title (`path`, a file's, when the head links to it), then its words. */
export function tooltip(fields: LineFields, form: LineForm, path?: string): string {
  const { verb, subject } = shownTitle(fields, form, undefined);
  const title =
    path !== undefined ? shown(path) : subject === undefined ? verb : `${verb}: ${subject}`;
  const words = headWords(fields, form);
  return words === undefined ? title : `${title}\n${words}`;
}

// MARK: the state

/** The word the core writes as the output of a call the owner stopped (`STOPPED`, src/core/reply/words.ts). */
const STOPPED = "Stopped";

/** Whether `output` is a stop's, the owner's or a restart's (`Stopped: the bot restarted`): that call ended in error and is not a failure. */
export const isStop = (output: string | undefined): boolean =>
  output === STOPPED || output?.startsWith(`${STOPPED}:`) === true;

/** The mark before a head: a failed call's, a stopped one's, else the generic call's. */
export type LineMark = "failed" | "stopped" | "call";

/** The mark `fields` draw. */
export const lineMark = ({ status, output }: LineFields): LineMark =>
  status !== "error" ? "call" : isStop(output) ? "stopped" : "failed";

/** How a background command's closed line ends (#166), timed from its start to the edit that closed it; none for every other line, a stopped one included. */
export function endWords(
  line: WorkLine,
): { readonly text: string; readonly failed: boolean } | undefined {
  const { task, agent, message, status, output, startedAt } = line.fields;
  const closed = status === "complete" || status === "error";
  if (!task || agent !== undefined || message || !closed || isStop(output)) return undefined;
  const failed = status === "error";
  const words = failed ? "× Failed" : "✓ Done";
  if (startedAt === undefined || line.ended === undefined) return { text: words, failed };
  return { text: `${words} · ${elapsed(line.ended - startedAt)}`, failed };
}

/** The words on the right of a head and their colour: how the line stands at `now`, or how a background command ended. */
export function lineStateWords(
  line: WorkLine,
  state: LineState,
  now: number,
): { readonly text: string; readonly tone: "agent" | "muted" | "ok" | "failed" } | undefined {
  switch (state.is) {
    case "running":
      return { text: runningWords(state.since, now), tone: "agent" };
    case "waiting":
      return { text: stateWords("waiting"), tone: "agent" };
    case "interrupted":
      return { text: "Interrupted", tone: "muted" };
    case "written": {
      const end = endWords(line);
      return end && { text: end.text, tone: end.failed ? "failed" : "ok" };
    }
  }
}

/** The count of an agent's calls. */
export const callsWords = (count: number): string => (count === 1 ? "1 call" : `${count} calls`);

/** The count of an agent's calls once its line is closed; none while it works, with no call, or on a line that is no agent's. */
export function callCount({ agent, message, status, calls }: LineFields): string | undefined {
  const closed = status === "complete" || status === "error";
  return agent !== undefined && !message && closed && calls > 0 ? callsWords(calls) : undefined;
}

// MARK: under the head

/** The most lines of an output the row shows. */
export const OUTPUT_LINES = 40;
const OUTPUT_CHARACTERS = 4_000;

/** `output` cut at a line's end to `OUTPUT_LINES` lines with the count of the rest; one past `OUTPUT_CHARACTERS` is cut between Characters. */
export function bounded(output: string): string {
  const lines = output.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop(); // a final line end opens no line
  let text = lines.slice(0, OUTPUT_LINES).join("\n");
  if (exceedsCharacters(text, OUTPUT_CHARACTERS))
    text = `${characters(text).slice(0, OUTPUT_CHARACTERS).join("")}…`;
  const rest = lines.length - OUTPUT_LINES;
  return rest > 0 ? `${text}\n… +${rest} lines` : text;
}

/** What a reply's window shows: its title and the whole output, its Markdown as written. */
export interface Reply {
  readonly title: string;
  readonly output: string;
}

/** The reply a card of words opens; none for a line with no message or no output. */
export function replyContent(fields: LineFields): Reply | undefined {
  const { message, output, title } = fields;
  if (!message || output === undefined) return undefined;
  return { title: formWords(lineForm(fields)) ?? shownInProse(title), output };
}

export type UnderHead =
  | { readonly is: "show"; readonly reply: Reply }
  | { readonly is: "output"; readonly text: string };

/** What stands under the head of a line with no preview: a message's `Show`, or a failed call's output. */
export function underHead(fields: LineFields): UnderHead | undefined {
  if (fields.preview) return undefined;
  const reply = replyContent(fields);
  if (reply && lineForm(fields) === "message") return { is: "show", reply };
  return fields.status === "error" && fields.output !== undefined
    ? { is: "output", text: bounded(fields.output) }
    : undefined;
}

// MARK: a preview's body

/** The name of a call's preview among the blocks the owner has opened: its line's reference, which an edit of the call keeps. */
export const callKey = (line: WorkLine): string => `call ${refKey(line.ref)}`;

/** The keys of the bodies a thread's calls can open. */
export const callKeys = (items: readonly Item[]): string[] =>
  items.flatMap((item) => (item.item === "line" ? [callKey(item)] : []));

// Counted from the body, so that a final line end on a row's edge opens none.
const bodyLines = (preview: LinePreview): number =>
  preview.rows.length === 0 ? 0 : lineCount(preview.body);

/** How many of a preview's body rows are drawn: all of them, or the first alone while a long body is closed (the rest hold lines it does not show). */
export const rowsDrawn = (preview: LinePreview, open: boolean): number =>
  open || !isLong(bodyLines(preview)) ? preview.rows.length : Math.min(1, preview.rows.length);

export interface BodyRow {
  /** The row's lines as drawn, invisible code points written as their numbers. */
  readonly text: string;
  readonly first: boolean;
  readonly last: boolean;
  /** The fold control of a long body, under its last drawn row. */
  readonly footer?: string;
}

/** The `index`th row of a preview's body as drawn; none for a row that is not drawn. */
export function bodyRow(preview: LinePreview, index: number, open: boolean): BodyRow | undefined {
  const drawn = rowsDrawn(preview, open);
  const row = index < drawn ? preview.rows[index] : undefined;
  if (row === undefined) return undefined;
  const total = bodyLines(preview);
  const last = index === drawn - 1;
  const footer = last ? foldLabel(total, open) : undefined;
  return {
    text: shown(isLong(total) && !open ? foldedText(row) : row),
    first: index === 0,
    last,
    ...(footer !== undefined && { footer }),
  };
}
