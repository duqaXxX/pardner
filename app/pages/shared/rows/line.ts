/**
 * A turn's line by its fields (turn work design 2.6 and 2.7): which form
 * it draws, its words as marked, and what of its output or preview shows. The words the terminal wrote are drawn as they came; the app owns the
 * state's words and an agent's.
 */

import { BACKGROUND, fenced, STOPPED } from "../../../../src/core/reply/words.ts";
import {
  characters,
  exceedsCharacters,
  shown,
  shownCommand,
  shownInProse,
} from "../../../../src/notification/marks.ts";
import { elapsed } from "../../../../src/text.ts";
import { foldedText, lineCount } from "../markdown/layout.ts";
import { read } from "../markdown/read.ts";
import { bodyText } from "../markdown/tree.ts";
import { says } from "../match.ts";
import { refKey } from "../reading/ids.ts";
import { isClosed, type LineFields, type LinePreview } from "../reading/message.ts";
import { stateWords } from "../reading/naming.ts";
import type { Item, LineState, WorkLine } from "../reading/thread.ts";
import { diffLines, numberedLine } from "./diff.ts";
import { previewParts, titleParts } from "./tool-title.ts";

// MARK: the forms and the head's words

/**
 * Whether the line is a notice of the daemon's own (#608), which the bot marks `step`: its title is a sentence, drawn whole unless it names
 * an agent as `type(task)` (`shownTitle`), and its mark alone says how it stands.
 */
export const isNoticeStep = ({ step }: LineFields): boolean => step === true;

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

/** Whether a click on the line shows the agent (#617): its launch line. A reply and a step of the daemon's own keep what they do. */
export const opensAgent = (fields: LineFields): boolean =>
  lineForm(fields) === "agent-asked" && !isNoticeStep(fields);

/**
 * The words the app writes in place of the line's title: an older bot's agent line and reply line,
 * which name no type, and nothing else (a newer bot's agent line is drawn `type(description)`, and
 * its reply is its card's own title).
 */
export const formWords = (form: LineForm, typed = false): string | undefined =>
  typed
    ? undefined
    : form === "agent-asked"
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
 * A head's title as drawn, which the head writes `Verb(subject)`: the verb is often the agent's own description (all of the title when it holds no `": "`), so it is marked as prose.
 * The subject is marked as code when it is the call's path or its command, else as prose (a search's query, an agent's task).
 */
export function shownTitle(
  fields: LineFields,
  form: LineForm,
  folder: string | undefined,
): { readonly verb: string; readonly subject?: string } {
  const words = formWords(form, fields.agentType !== undefined);
  if (words !== undefined) return { verb: words };
  // An agent's report and a resumed agent are titled `type(task)` after their words, as a launch row is drawn.
  const named =
    fields.agentType !== undefined && (form === "agent-replied" || isNoticeStep(fields))
      ? previewParts(fields.title)
      : undefined;
  if (named?.subject !== undefined)
    return { verb: shownInProse(named.verb), subject: shownInProse(named.subject) };
  if (isNoticeStep(fields)) return { verb: shownInProse(fields.title) };
  // The terminal's own head for an agent: its type, and the task it was given.
  if (form === "agent-asked" && fields.agentType !== undefined && fields.agent !== undefined)
    return { verb: shownInProse(fields.agentType), subject: shownInProse(fields.agent) };
  const { verb, subject, isPath } =
    (fields.preview && previewParts(fields.preview.title)) ||
    titleParts(fields.preview?.title ?? fields.title, fields.path, folder);
  if (subject === undefined) return { verb: shownInProse(verb) };
  const mark = isPath || isCommand(subject, fields.details) ? shown : shownInProse;
  return { verb: shownInProse(verb), subject: mark(subject) };
}

/** A head's title as one string, `Verb(subject)`, where it is not drawn part by part. */
export const headText = ({
  verb,
  subject,
}: {
  readonly verb: string;
  readonly subject?: string;
}) => (subject === undefined ? verb : `${verb}(${subject})`);

/**
 * A preview's summary without the ` to <path>` its title already shows (`Wrote 12 lines to src/a.ts` under `Write(src/a.ts)`): the
 * terminal writes the path once. The summary's own words when it ends in no such path or would be left empty.
 */
function summaryWords({ title, summary }: LinePreview): string {
  const subject = previewParts(title)?.subject;
  const tail = ` to ${subject}`;
  return subject !== undefined && summary.length > tail.length && summary.endsWith(tail)
    ? summary.slice(0, -tail.length)
    : summary;
}

/**
 * What follows the title, marked as drawn: an agent's model and effort, or its task when an older bot wrote the line (a reply's title says it all); else the preview's summary or the details. The
 * command line of a timed call and a preview's summary, which may still hold a path (one its title does not show), are code; the rest is prose.
 */
export function headWords(fields: LineFields, form: LineForm): string | undefined {
  if (form === "agent-asked") {
    if (fields.agentType === undefined)
      return fields.agent === undefined ? undefined : shownInProse(fields.agent);
    const ran = [fields.model, fields.effort].filter((word) => word !== undefined);
    return ran.length === 0 ? undefined : shownInProse(`\u00b7 ${ran.join(" \u00b7 ")}`);
  }
  // The time and the calls of a report that is its agent's end.
  if (form === "agent-replied")
    return fields.details === undefined ? undefined : shownInProse(fields.details);
  if (fields.preview) return shown(summaryWords(fields.preview));
  const { details } = fields;
  if (details === undefined) return undefined;
  return details.startsWith(COMMAND) ? shown(details) : shownInProse(details);
}

/** Whether the row of a command leaves it out: its title describes it, and a click shows it whole. */
function hidesCommand({ title, path, details, detail, preview }: LineFields): boolean {
  if (preview || detail?.input === undefined || !details?.startsWith(COMMAND)) return false;
  const { subject } = titleParts(title, path, undefined);
  return subject === undefined || !isCommand(subject, details);
}

/**
 * `headWords` as a row writes them: it says with an icon that a line runs in the background (`backgroundWords`), and leaves a described
 * command to the opened row.
 */
export function rowWords(fields: LineFields, form: LineForm): string | undefined {
  const words = headWords(fields, form);
  return words === BACKGROUND || (form === "call" && hidesCommand(fields)) ? undefined : words;
}

/** An agent's details (its calls, one to a line) on rows of their own under the head: a call's stay in its head. */
export const agentDetails = (fields: LineFields, form: LineForm): string | undefined =>
  form === "agent-asked" && fields.details !== undefined && fields.details !== BACKGROUND
    ? shownInProse(fields.details)
    : undefined;

/** What a head's tooltip says, so that what is cut is not lost: its title (`path`, a file's, when the head links to it), then its words. */
export function tooltip(fields: LineFields, form: LineForm, path?: string): string {
  const title = path !== undefined ? shown(path) : headText(shownTitle(fields, form, undefined));
  const words = rowWords(fields, form);
  return words === undefined ? title : `${title}\n${words}`;
}

// MARK: the state

/** Whether `output` is a stop's, the owner's or a restart's (`Stopped: the bot restarted`): that call ended in error and is not a failure. */
export const isStop = (output: string | undefined): boolean =>
  output === STOPPED || output?.startsWith(`${STOPPED}:`) === true;

/** The mark before a head: a failed call's, a stopped one's, else the generic call's. */
export type LineMark = "failed" | "stopped" | "call";

/** The mark `fields` draw. */
export const lineMark = ({ status, output }: LineFields): LineMark =>
  status !== "error" ? "call" : isStop(output) ? "stopped" : "failed";

/** How a background command's closed line ended (#166), timed from its start to the edit that closed it; none for every other line, a stopped one included. */
export function endWords(
  line: WorkLine,
): { readonly time?: string; readonly failed: boolean } | undefined {
  const { task, agent, message, status, output, startedAt, kind } = line.fields;
  if (!task || agent !== undefined || message || !isClosed(status) || isStop(output))
    return undefined;
  // Only a command ran for a time that ends well or not (#608); a task line with no kind (an older bot's, the Monitor) keeps its end.
  if (isNoticeStep(line.fields) || (kind !== undefined && kind !== "shell")) return undefined;
  const failed = status === "error";
  if (startedAt === undefined || line.ended === undefined) return { failed };
  return { time: elapsed(line.ended - startedAt), failed };
}

/**
 * What the icon of a row's line says where it runs in the background or ran there: a line the bot marks `background`, or whose details
 * say it (`BACKGROUND`). An older bot's line holds neither once closed: there a command's line tells it (`endWords`), and an agent's,
 * which keeps its call's start only where its task went to the background (`TurnRenderer`, src/core/reply/renderer.ts).
 */
export function backgroundWords(line: WorkLine): string | undefined {
  const { background, details, status, task, agent, message, output, startedAt } = line.fields;
  const closed = isClosed(status);
  if (background || details === BACKGROUND) return closed ? "Ran in background" : BACKGROUND;
  const agentRan =
    closed && task && agent !== undefined && !message && startedAt !== undefined && !isStop(output);
  return agentRan || endWords(line) ? "Ran in background" : undefined;
}

/** How a line stands, after its title and words: its time, and a word in a colour of its own where the time does not say it. */
export interface Stands {
  readonly time?: string;
  readonly word?: { readonly text: string; readonly tone: "waiting" | "muted" | "failed" };
}

/** How the line stands at `now`, or how a background command ended; none where there is nothing to say. */
export function lineStateWords(line: WorkLine, state: LineState, now: number): Stands | undefined {
  switch (state.is) {
    case "running":
      return state.since === undefined ? undefined : { time: elapsed(now - state.since) };
    case "waiting":
      return { word: { text: stateWords("waiting"), tone: "waiting" } };
    case "interrupted":
      return { word: { text: "Interrupted", tone: "muted" } };
    case "written": {
      const end = endWords(line);
      if (!end) return undefined;
      const { time, failed } = end;
      if (!failed) return time === undefined ? undefined : { time };
      const word = { text: "failed", tone: "failed" } as const;
      return time === undefined ? { word } : { time, word };
    }
  }
}

/** The count of an agent's calls. */
export const callsWords = (count: number): string => (count === 1 ? "1 call" : `${count} calls`);

/**
 * The count of an agent's calls once its line is closed; none while it works, with no call, on a line that is no agent's, and on a newer bot's
 * agent line, whose end line says the count.
 */
export function callCount({
  agent,
  agentType,
  message,
  status,
  calls,
}: LineFields): string | undefined {
  return agent !== undefined && agentType === undefined && !message && isClosed(status) && calls > 0
    ? callsWords(calls)
    : undefined;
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

/** What the window of a failed hook's words shows: its title and the whole output, its Markdown as written. */
export interface Reply {
  readonly title: string;
  readonly output: string;
}

/** The words of a message or of an agent's reply, its Markdown as written, which its opened step draws; none for any other line. */
export const messageWords = ({ message, output }: LineFields): string | undefined =>
  message ? output : undefined;

/** A failed hook's row under a head: its words on one line, and what a click opens when the hook said more than the words. */
export interface HookRow {
  readonly words: string;
  readonly reply?: Reply;
}

/** The rows of a line's failed hooks, in the order the bot wrote them; an entry with no text only counts the failures left out. */
export function hookRows({ hookFailures = [] }: LineFields): HookRow[] {
  return hookFailures.map(({ title, line, text, count }) => ({
    words: shownInProse(
      `${title}${count > 1 && text !== "" ? ` \u00d7${count}` : ""}${line === "" ? "" : `: ${line}`}`,
    ),
    ...(text !== "" && { reply: { title: shownInProse(title), output: fenced(text) } }),
  }));
}

/**
 * The error a failed call says under its closed head; none where its detail holds the output (#608), where its preview stands for it
 * or where a message's words are opened.
 */
export function underHead(fields: LineFields): string | undefined {
  const { preview, detail, status, output } = fields;
  if (preview || detail?.output !== undefined || lineForm(fields) === "message") return undefined;
  return status === "error" && output !== undefined ? bounded(shownInProse(output)) : undefined;
}

// MARK: an opened row

/**
 * Whether the row has something to show on a click (#608): a detail, a preview with lines, or the words of a message or of an agent's
 * reply. An error shows under the head already, and a record has no head.
 */
export function canOpen(fields: LineFields): boolean {
  const { preview, detail } = fields;
  if (preview?.record) return false;
  return Boolean(detail || preview?.rows.length || messageWords(fields) !== undefined);
}

/** A call's input as its opened step draws it: a shell command after `$ `. */
export const inputText = (input: string, kind: LineFields["kind"]): string =>
  kind === "shell" ? `$ ${shownCommand(input)}` : shown(input);

// MARK: a step's parts

/** The words of a record, a line that is them alone, with no head and no part; none for any other line. */
export const recordWords = ({ preview }: LineFields): string | undefined =>
  preview?.record ? shownInProse(preview.body) : undefined;

/** A text a step holds under its head. Its row and the saved transcript each draw it their own way. */
export type StepPart =
  | { readonly is: "agent"; readonly text: string }
  | { readonly is: "hook"; readonly row: HookRow }
  | { readonly is: "error"; readonly text: string }
  | { readonly is: "input"; readonly text: string; readonly prose: boolean }
  | { readonly is: "words"; readonly text: string }
  | { readonly is: "output"; readonly text: string }
  | { readonly is: "preview"; readonly preview: LinePreview };

/**
 * The parts of the step `fields` in the order they are drawn: its agent's details, its failed hooks and the error it says, then, with
 * `open`, what it was given, a message's words, its output and its preview's body. Words drawn as prose are as written.
 */
export function stepParts(fields: LineFields, open: boolean): StepPart[] {
  const { detail, preview, kind } = fields;
  const agent = agentDetails(fields, lineForm(fields));
  const said = messageWords(fields);
  // An opened message says its failure itself.
  const under = open && said !== undefined ? undefined : underHead(fields);
  const parts: StepPart[] = [];
  if (agent !== undefined) parts.push({ is: "agent", text: agent });
  for (const row of hookRows(fields)) parts.push({ is: "hook", row });
  if (under !== undefined) parts.push({ is: "error", text: under });
  if (!open) return parts;
  if (detail?.input !== undefined) {
    const prose = detail.prose === true;
    const text = prose ? detail.input : inputText(detail.input, kind);
    parts.push({ is: "input", text, prose });
  }
  if (said !== undefined) parts.push({ is: "words", text: said });
  if (detail?.output !== undefined) parts.push({ is: "output", text: detail.output });
  if (preview?.body) parts.push({ is: "preview", preview });
  return parts;
}

/** The lines of a step's output that show before `Show more`, and the last ones a failed call's shows after its first. */
export const OUTPUT_SHOWN = 4;
const FAILED_TAIL = 3;

/** The lines of `output` as drawn, those of them a closed step draws and those it holds back. */
function outputCut(output: string, failed: boolean) {
  // Spaces at a line's end draw nothing, and would count as a line cut short by the width.
  const lines = shown(output)
    .split("\n")
    .map((line) => line.trimEnd());
  // A final line end opens no line.
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  lines.length = end;
  if (lines.length <= OUTPUT_SHOWN) return { lines, closed: lines, held: [] };
  return failed
    ? {
        lines,
        closed: [lines[0], ...lines.slice(-FAILED_TAIL)],
        held: lines.slice(1, -FAILED_TAIL),
      }
    : { lines, closed: lines.slice(0, OUTPUT_SHOWN), held: lines.slice(OUTPUT_SHOWN) };
}

/**
 * `output` as an opened step draws it, invisible code points written as their numbers: closed, its first lines, or a failed call's
 * first line and its last ones, where the error is; `more` says that lines are held back while closed. A line may also be cut at its
 * end by the box's width, which only the drawing knows.
 */
export function outputShown(
  output: string,
  failed: boolean,
  open: boolean,
): { readonly text: string; readonly more: boolean } {
  const { lines, closed, held } = outputCut(output, failed);
  return { text: (open ? lines : closed).join("\n"), more: held.length > 0 };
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

/** The lines a closed preview shows (#608). */
export const PREVIEW_LINES = 4;

// The last line of a body the bot cut: how many lines of the file it left out (`previews.ts`, `fitLine`).
const LEFT_OUT = /^\u2026 \+(\d+) lines?$/;

/** The lines of the file a preview's body holds, and the lines of the file: more where the bot cut it. */
function previewCounts(preview: LinePreview): { held: number; total: number } {
  const { body } = preview;
  const end = body.endsWith("\n") ? body.length - 1 : body.length;
  const last = body.slice(body.lastIndexOf("\n", end - 1) + 1, end);
  const left = Number(LEFT_OUT.exec(last)?.[1] ?? 0);
  const held = bodyLines(preview) - (left > 0 ? 1 : 0);
  return { held, total: held + left };
}

const isCut = (preview: LinePreview): boolean => previewCounts(preview).held > PREVIEW_LINES;

/** How many of a preview's body rows are drawn: all of them, or the first alone while a long body is closed (the rest hold lines it does not show). */
export const rowsDrawn = (preview: LinePreview, open: boolean): number =>
  open || !isCut(preview) ? preview.rows.length : Math.min(1, preview.rows.length);

/**
 * Whether a preview's body is a created file's, whose lines the core numbers 1, 2, 3, then `… +N lines` past its first ones (src/core/reply/previews.ts): no diff, which has its own
 * numbers, no plain words, and every line carrying its own number, so that a body of another shape keeps its leading digits as words.
 */
export const numbersLines = ({ language, plain, record, body }: LinePreview): boolean =>
  language === "" &&
  !plain &&
  !record &&
  body !== "" &&
  body.split("\n").every(
    (line, index, lines) =>
      numberedLine(line).number.trim() === String(index + 1) ||
      // The count of the lines past the core's first ones, after them.
      (index > 0 && index === lines.length - 1 && line.startsWith("… +")),
  );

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
  const { held, total } = previewCounts(preview);
  const cut = held > PREVIEW_LINES;
  const last = index === drawn - 1;
  const footer = !last || !cut ? undefined : open ? "Show less" : showAll(held, total);
  return {
    text: shown(cut && !open ? foldedText(row, PREVIEW_LINES) : row),
    first: index === 0,
    last,
    ...(footer !== undefined && { footer }),
  };
}

const showAll = (held: number, total: number): string =>
  total > held ? `Show ${held} of ${total} lines` : `Show all ${held} lines`;

// MARK: the words of a search

/** Whether the lines a closed output holds back say `words`. */
export const outputCutHolds = (output: string, failed: boolean, words: string): boolean =>
  outputCut(output, failed).held.some((line) => says(line, words));

/** A preview's lines as words are marked in them: without their numbers. */
function previewLines(preview: LinePreview): string[] {
  const { body, language } = preview;
  const lines =
    language === "diff"
      ? diffLines(body).map((line) => line.text)
      : numbersLines(preview)
        ? body.split("\n").map((line) => numberedLine(line).text)
        : body.split("\n");
  return lines.map(shown);
}

/** Whether the lines a closed preview holds back say `words`. */
export const previewCutHolds = (preview: LinePreview | undefined, words: string): boolean =>
  preview !== undefined &&
  previewLines(preview)
    .slice(PREVIEW_LINES)
    .some((line) => says(line, words));

/** A Markdown text's words as it is drawn, without its marks; a text the reader refuses is drawn as written. */
function proseWords(text: string): string {
  const decision = read(text);
  return decision.type === "read"
    ? decision.pieces.map((piece) => bodyText(piece.body)).join("\n")
    : text;
}

/** Whether `words` stand in what only the opened step of a line draws: a hit in the head alone is marked there. */
export function stepHides(fields: LineFields, words: string): boolean {
  if (!canOpen(fields)) return false;
  const { detail, preview, kind } = fields;
  const input = detail?.input;
  const prose = [detail?.prose ? input : undefined, messageWords(fields)];
  return [
    ...(input === undefined || detail?.prose ? [] : [inputText(input, kind)]),
    ...(detail?.output === undefined ? [] : [shown(detail.output)]),
    // The Markdown as written, which the search matches, and as drawn, without its marks.
    ...prose.flatMap((text) => (text === undefined ? [] : [shown(text), proseWords(text)])),
    ...(preview ? previewLines(preview) : []),
  ].some((text) => says(text, words));
}
