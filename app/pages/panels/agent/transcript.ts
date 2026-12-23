/**
 * What an agent's view draws of its run (#617), and writes of it to a file: the prompt, the steps and texts as a thread's rows
 * take them, the report, the status and the details. Plain values, no DOM.
 */
import { fenced } from "../../../../src/core/reply/words.ts";
import { viewerName } from "../../../viewer-name.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { isClosed } from "../../shared/reading/message.ts";
import { dateTime, elapsed, preciseTime, type Region } from "../../shared/reading/naming.ts";
import { type Item, newThread, type Thread } from "../../shared/reading/thread.ts";
import {
  lineForm,
  lineMark,
  recordWords,
  rowWords,
  type StepPart,
  shownTitle,
  stepParts,
} from "../../shared/rows/line.ts";
import type { AgentEntry, AgentFacts } from "./answer.ts";
import type { AgentContent } from "./content.ts";

/** What stands between the prompt and the report: a stretch of steps and texts, or a later instruction of the caller's. */
export type Part =
  | { readonly is: "steps"; readonly thread: Thread }
  | { readonly is: "instruction"; readonly text: string; readonly key: string }
  /** The report of a run that was spoken to again; `labelled` where the agent marked it as one. */
  | {
      readonly is: "report";
      readonly text: string;
      readonly key: string;
      readonly labelled: boolean;
    };

export interface Transcript {
  readonly prompt?: string;
  readonly parts: readonly Part[];
  /** The last text of an ended run. */
  readonly report?: string;
}

/**
 * Where the report of each run that was spoken to again stands, and whether it was marked as one. With none marked, the text the run
 * ended on stands for it: it can also be a remark the instruction arrived after, so it is not labelled.
 */
function earlierReports(entries: readonly AgentEntry[]): ReadonlyMap<number, boolean> {
  const reports = new Map<number, boolean>();
  let marked: number | undefined;
  entries.forEach((entry, position) => {
    if (entry.is === "text" && entry.report) marked = position;
    if (entry.is !== "instruction") return;
    if (marked !== undefined) reports.set(marked, true);
    else if (entries[position - 1]?.is === "text") reports.set(position - 1, false);
    marked = undefined;
  });
  return reports;
}

export function transcriptOf(
  entries: readonly AgentEntry[],
  facts: AgentFacts | undefined,
  bot: Hex,
  run = "",
): Transcript {
  const last = entries.at(-1);
  const report = facts?.ended && last?.is === "text" ? last.text : undefined;
  const time = facts?.start ?? 0;
  let prompt: string | undefined;
  const parts: Part[] = [];
  let items: Item[] = [];
  const flush = () => {
    if (items.length > 0)
      parts.push({ is: "steps", thread: { ...newThread("agent"), bot, items } });
    items = [];
  };
  const reports = earlierReports(entries);
  // An entry's place in the run keys its rows, which an answer that replaces it keeps. What the owner opens of them is kept by these
  // keys for the page's life, so each run's are its own.
  entries.slice(0, report === undefined ? undefined : -1).forEach((entry, position) => {
    if (entry.is === "prompt") prompt ??= entry.text;
    else if (entry.is === "instruction") {
      flush();
      parts.push({ is: "instruction", text: entry.text, key: `instruction ${run} ${position}` });
    } else if (entry.is === "text" && reports.has(position)) {
      flush();
      const labelled = reports.get(position) === true;
      parts.push({ is: "report", text: entry.text, key: `report ${run} ${position}`, labelled });
    } else if (entry.is === "text")
      items.push({
        item: "answer",
        ref: { device: bot, name: `text ${run} ${position}` },
        position,
        time,
        markdown: entry.text,
        done: true,
        continues: false,
        last: false,
      });
    else if (entry.is === "call")
      items.push({
        item: "line",
        ref: { device: bot, name: entry.id },
        position,
        time,
        fields: entry.line,
      });
  });
  flush();
  return {
    ...(prompt !== undefined && { prompt }),
    parts,
    ...(report !== undefined && { report }),
  };
}

/** The run's status in a word; with no answer yet, or none of an ended run's (the bot restarted), what the step's line says. */
export function statusWord(
  facts: AgentFacts | undefined,
  line: AgentContent["status"],
  stopped?: boolean,
): string | undefined {
  if (facts && !facts.ended) return "Running";
  if (facts?.status !== undefined) {
    if (facts.status === "failed") return "Failed";
    return facts.status === "stopped" || facts.status === "killed" ? "Stopped" : "Finished";
  }
  // A stop ends a line as complete or as error, and its words alone tell it.
  if (stopped) return "Stopped";
  if (line === "complete") return "Finished";
  if (line === "error") return "Failed";
  // A line that ran at the click says nothing of a run that has ended since.
  return facts || line === undefined ? undefined : "Running";
}

export interface Detail {
  readonly label: string;
  readonly value: string;
  /** The date and the time whole, for a time's tooltip. */
  readonly title?: string;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/**
 * A row for each value the answer or the step's line has; a running run's duration counts to `now`. With `following` false the view
 * hears of the run no more: of a run that had not ended it says no status and counts no time.
 */
export function detailsOf(
  content: AgentContent,
  facts: AgentFacts | undefined,
  now: number,
  region: Region = {},
  following = true,
): readonly Detail[] {
  const out: Detail[] = [];
  const row = (label: string, value: string | undefined, title?: string) => {
    if (value) out.push({ label, value, ...(title !== undefined && { title }) });
  };
  const at = (label: string, ms: number | undefined) => {
    if (ms !== undefined) row(label, preciseTime(ms, region), dateTime(ms, region));
  };
  const ended = facts ? facts.ended : content.status !== undefined && isClosed(content.status);
  if (following || ended) row("Status", statusWord(facts, content.status, content.stopped));
  row("Agent type", content.agentType && shownInProse(content.agentType));
  row("Model", shownInProse(facts?.model ?? content.model ?? ""));
  row("Effort", shownInProse(facts?.effort ?? content.effort ?? ""));
  const start = facts?.start;
  const end = facts?.ended ? facts.end : undefined;
  at("Start", start);
  at("End", end);
  const until = facts?.ended ? end : following ? now : undefined;
  if (start !== undefined && until !== undefined) row("Duration", elapsed(until - start));
  // A line counts no call as none; an answer's 0 is a value.
  const calls = facts?.calls ?? (content.calls || undefined);
  row("Calls", calls === undefined ? undefined : String(calls));
  // `212k`, and `1.5M` for millions.
  if (facts?.tokens !== undefined) row("Tokens", compact.format(facts.tokens).replace("K", "k"));
  row("Folder", facts?.folder && shown(facts.folder));
  return out;
}

const indented = (block: string) => block.replace(/^(?=.)/gm, "  ");

/** One of a step's parts as the file writes it; none for an agent's details that are empty. */
function partMarkdown(part: StepPart): string | undefined {
  switch (part.is) {
    case "agent":
      return part.text === "" ? undefined : fenced(part.text);
    case "hook":
      return `\u2717 ${part.row.words}`;
    case "error":
      return fenced(part.text);
    // Words the step draws as prose are written as they are.
    case "input":
      return part.prose ? shownInProse(part.text) : fenced(part.text);
    case "words":
      return shownInProse(part.text);
    case "output":
      return fenced(shown(part.text));
    case "preview":
      return fenced(shown(part.preview.body), part.preview.language === "diff" ? "diff" : "");
  }
}

/** A step as a list item: its head, then the parts of its opened step (`stepParts`). */
function stepMarkdown(item: Extract<Item, { item: "line" }>, folder: string | undefined): string {
  const { fields } = item;
  const record = recordWords(fields);
  if (record !== undefined) return `- ${record}`;
  const form = lineForm(fields);
  const { verb, subject } = shownTitle(fields, form, folder);
  const words = rowWords(fields, form);
  const mark = lineMark(fields);
  const head = [
    subject === undefined ? verb : `${verb}(${subject})`,
    words,
    mark === "call" ? undefined : `(${mark})`,
  ];
  const blocks = stepParts(fields, true).map(partMarkdown);
  return [
    `- ${head.filter(Boolean).join(" ")}`,
    ...blocks.flatMap((block) => (block === undefined ? [] : [indented(block)])),
  ].join("\n\n");
}

/** The file `Save transcript…` writes: what the view shows, as Markdown. */
export function transcriptMarkdown({
  name,
  subtitle,
  details,
  transcript,
  folder,
}: {
  name: string;
  subtitle: string;
  details: readonly Detail[];
  transcript: Transcript;
  folder: string | undefined;
}): string {
  const blocks = [`# ${name}`, subtitle];
  if (details.length > 0)
    blocks.push(details.map(({ label, value }) => `- ${label}: ${value}`).join("\n"));
  const { prompt, parts, report } = transcript;
  if (prompt !== undefined) blocks.push("## Prompt", shownInProse(prompt));
  if (parts.length > 0) blocks.push("## Transcript");
  for (const part of parts) {
    if (part.is === "instruction") blocks.push("### Instruction", shownInProse(part.text));
    else if (part.is === "report")
      blocks.push(...(part.labelled ? ["### Report"] : []), shownInProse(part.text));
    else
      for (const item of part.thread.items)
        if (item.item === "answer") blocks.push(shownInProse(item.markdown));
        else if (item.item === "line") blocks.push(stepMarkdown(item, folder));
  }
  if (report !== undefined) blocks.push("## Report", shownInProse(report));
  return `${blocks.join("\n\n")}\n`;
}

/** The name the save dialog proposes: the agent and its task on one line, with no folder and no character a file system refuses. */
export function savedName(agent: string, task: string): string {
  const named = [agent, task].filter((part) => part.trim() !== "").join(" - ");
  return viewerName(`${named.replace(/[/\\:]/g, "-").replace(/\s+/g, " ")}.md`);
}
