/**
 * The few tools the terminal shows in words of its own, drawn from what the agent declares.
 *
 * Rendering stays generic: a tool the agent's `ToolVocabulary` does not name shows as its name,
 * counted when it ran more than once, and its line, with no change anywhere. For the tools it
 * names, the terminal writes a sentence or a preview instead, and `Previews` reproduces it from
 * what the agent's events carry. What a changing tool did to a file arrives as the seam's
 * `FileChange`, which a back end reads from the agent's own shape and gives as null for any
 * other: the generic line is shown then. An answered question is the exception: its lines come
 * from the questions and answers the daemon itself sent back (`answered`), not from a result.
 */
import type { DiffHunk, FileChange, Question, StepKind, ToolVocabulary } from "../../agent/seam.ts";
import type { Preview, TaskUpdate } from "../../chat/seam.ts";
import { subjectOf, type ToolSubject } from "../../notification/subject.ts";
import { blank, cutLines, len } from "../../text.ts";
import { ANSWERED, EDITED_EVERYWHERE, fill, type Names, named } from "../texts.ts";
import { oneLine, spaced, splitLines, TITLE_LIMIT } from "./words.ts";

// A diff line's colour where a chat draws none (mobile); an emoji is two columns wide, so a
// context line gets two spaces and the numbers stay aligned.
export const MARKS: Readonly<Record<string, string>> = {
  "-": "\u{1f7e5}",
  "+": "\u{1f7e9}",
  " ": "  ",
};
// What a new file's preview holds of it, then how many lines it leaves out: the app opens it past
// its first ones (step detail design D1).
export const NEW_FILE_LINES = 200;
const NEW_FILE_LIMIT = 20_000;
// What a step's detail keeps of a call's input and of its result (step detail design D1).
const DETAIL_LIMIT = 4_000;
const DETAIL_LINES = 30;
const RESUMING = "\u23bf Resuming agent {id}";
// The terminal names an agent by the first characters of its id.
const AGENT_ID_CHARS = 7;
const COMMAND_LIMIT = 200;
// Two spaces and a number after `sign ` would read as the number of a numbered line (`diff`):
// such a text takes a tab after its sign, where any other takes a space.
const LIKE_NUMBERED = /^ {2} *[0-9]+ /;

/** The line that says the task `taskId` is resumed. */
export function resuming(taskId: string): string {
  return fill(RESUMING, { id: taskId.slice(0, AGENT_ID_CHARS) });
}

function counted(n: number, noun = "line"): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** The parts of a POSIX path as Python's `PurePosixPath` keeps them: no empty part, no `.`. */
function parts(path: string): string[] {
  return path.split("/").filter((part) => part !== "" && part !== ".");
}

/** The path as the terminal names it: relative to the session's folder when inside it. */
function shown(path: string, cwd: string | null): string {
  if (!cwd) return path;
  const base = parts(cwd);
  const inner = parts(path);
  const inside =
    path.startsWith("/") === cwd.startsWith("/") &&
    base.length <= inner.length &&
    base.every((part, index) => inner[index] === part);
  if (!inside) return path;
  return inner.slice(base.length).join("/") || ".";
}

/**
 * Lines added and removed, and the hunks numbered as the terminal numbers them: a removed line
 * by its old number, any other by its new one, `...` between hunks. The sign leads the line,
 * where a desktop chat's diff highlighting looks for it; a coloured square follows, since a
 * mobile one does not highlight (measured 2026-09-27): `-🟥 7 sette`, `+🟩 7 7`. A hunk with no
 * line numbers is its removed and added lines alone: `- sette`, `+ 7`.
 */
function diff(
  hunks: readonly DiffHunk[],
): { added: number; removed: number; body: string[] } | null {
  let added = 0;
  let removed = 0;
  const rows: [number: number, text: string][] = [];
  for (const [index, hunk] of hunks.entries()) {
    let { oldStart: old, newStart: fresh } = hunk;
    if (index > 0) rows.push([0, "..."]);
    for (const line of hunk.lines) {
      const sign = line.charAt(0);
      const text = line.slice(1);
      if (hunk.unnumbered) {
        rows.push([0, `${sign}${LIKE_NUMBERED.test(text) ? "\t" : " "}${text}`]);
        if (sign === "-") removed += 1;
        else if (sign === "+") added += 1;
      } else if (sign === "-") {
        rows.push([old, `-${text}`]);
        old += 1;
        removed += 1;
      } else if (sign === "+") {
        rows.push([fresh, `+${text}`]);
        fresh += 1;
        added += 1;
      } else if (sign === " ") {
        rows.push([fresh, ` ${text}`]);
        old += 1;
        fresh += 1;
      } else if (sign !== "\\") {
        // `\ No newline at end of file` is about the line above: skipped
        return null;
      }
    }
  }
  const width = String(Math.max(0, ...rows.map(([n]) => n))).length;
  const body = rows.map(([n, text]) => {
    const sign = text.charAt(0);
    return n === 0 ? text : `${sign}${MARKS[sign]} ${String(n).padStart(width)} ${text.slice(1)}`;
  });
  return { added, removed, body };
}

function changed(added: number, removed: number): string {
  const said = added > 0 ? [`Added ${counted(added)}`] : [];
  if (removed > 0) {
    said.push(said.length > 0 ? `removed ${counted(removed)}` : `Removed ${counted(removed)}`);
  }
  return said.join(", ") || "No change";
}

/**
 * The answers to a question as the terminal keeps them: a line per question that has one,
 * `· question → answer`, a multi-select's answers joined by commas. Null with no answer.
 * `names` fill the title, which names who wrote the questions.
 */
export function answered(
  questions: readonly Pick<Question, "text">[],
  answers: Readonly<Record<string, string | readonly string[]>>,
  names: Names,
): Preview | null {
  const lines: string[] = [];
  for (const question of questions) {
    const answer = Object.hasOwn(answers, question.text) ? (answers[question.text] ?? "") : "";
    const said = typeof answer === "string" ? answer : answer.join(", ");
    if (said !== "") {
      // One line each, however the question or a typed answer was written.
      lines.push(`· ${spaced(question.text)} → ${spaced(said)}`);
    }
  }
  if (lines.length === 0) return null;
  return {
    title: named(ANSWERED, names),
    summary: "",
    body: lines.join("\n"),
    language: "",
    plain: true,
    record: true,
  };
}

/** What a line's step opens to (`TaskUpdate.detail`). */
export type Detail = NonNullable<TaskUpdate["detail"]>;

/** Every input of a call, one `key: value` each; a value that is no text is written as JSON. */
function everyInput(input: Readonly<Record<string, unknown>>): string {
  return Object.entries(input)
    .flatMap(([key, value]) => {
      if (value === undefined) return [];
      return `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`;
    })
    .join("\n");
}

/** A result's text as a step keeps it, a failed one with its end; null when it says nothing. */
export function detailOutput(output: string | null, failed: boolean): string | null {
  if (output === null || blank(output)) return null;
  const text = splitLines(output).join("\n").trimEnd();
  return cutLines(text, DETAIL_LIMIT, { lines: DETAIL_LINES, keepEnd: failed });
}

/** Whether `input[key]` holds text, for a tool the vocabulary lists with that key. */
function inputText(
  keys: Readonly<Record<string, string>>,
  name: string,
  input: Readonly<Record<string, unknown>>,
): string | null {
  const said = Object.hasOwn(keys, name) ? input[keys[name] as string] : undefined;
  return typeof said === "string" && said.trim() !== "" ? said : null;
}

/**
 * What an agent's `ToolVocabulary` makes of its tools: the terminal's words for a call, the
 * calls a reply holds, the preview of a change and the plan an approval asks for. An agent that
 * declares nothing gets the generic view for every tool.
 */
export class Previews {
  readonly #tools: ToolVocabulary;

  constructor(tools: ToolVocabulary) {
    this.#tools = tools;
  }

  /**
   * Whether a reply holds a call of that tool until it ends: one that shows a preview of its
   * change, or a question the owner answers, which leaves a record in place of its card. A stream
   * cannot take back a card, and a call that ended well is its preview alone.
   */
  holds(name: string): boolean {
    return (
      Object.hasOwn(this.#tools.previews, name) ||
      this.#tools.askers.includes(name) ||
      this.launches(name)
    );
  }

  /**
   * Whether the tool starts a task. A reply holds a call of one until its task says how it runs:
   * in the background its line stays, as the work's.
   */
  launches(name: string): boolean {
    return this.#tools.launchers.includes(name);
  }

  /**
   * The input of a call of `name` that its permission request shows (`ToolVocabulary.subjects`); null when the call holds none of
   * them. Its quiet inputs hold for a tool that `commanded` or `files` name with that key alone: what another tool's `description`
   * changes is not known.
   */
  subject(name: string, input: Readonly<Record<string, unknown>>): ToolSubject | null {
    const found = subjectOf(this.#tools.subjects, input);
    if (!found) return null;
    const { commanded, files } = this.#tools;
    const own = commanded[name] === found.key || files[name] === found.key;
    return { ...found, quiet: own ? found.quiet : [] };
  }

  /** The terminal's title for a call that runs, where it has one of its own; null for any other. */
  described(name: string, input: Readonly<Record<string, unknown>>): string | null {
    const said = inputText(this.#tools.described, name, input);
    return said === null ? null : oneLine(said, TITLE_LIMIT);
  }

  /**
   * The line a call the terminal times lists under its title (`$ sleep 20`); null for any other
   * call, and for one whose input holds no text there.
   */
  commandLine(name: string, input: Readonly<Record<string, unknown>>): string | null {
    const said = inputText(this.#tools.commanded, name, input);
    return said === null ? null : `$ ${oneLine(said, COMMAND_LIMIT)}`;
  }

  /**
   * The input a call's step keeps, by the kind of its step, cut to its cap; null where it keeps
   * none, a tool that asks the owner included, whose input is the question itself, and the one that
   * proposes a plan, which its card shows. A write keeps
   * every input until a preview stands for it, which only its end says.
   */
  detailInput(name: string, input: Readonly<Record<string, unknown>>): Detail | null {
    const kind = this.kindOf(name);
    const { askers, inputs, commanded } = this.#tools;
    if (kind === "agent" || askers.includes(name) || name === this.#tools.plan?.tool) return null;
    const named = Object.hasOwn(inputs, name) ? inputs[name] : undefined;
    let said: string | null;
    if (named !== undefined) said = inputText({ [name]: named.key }, name, input);
    else if (Object.hasOwn(commanded, name)) said = inputText(commanded, name, input);
    else if (kind === "read" || kind === "shell" || kind === "skill") said = null;
    else said = everyInput(input);
    if (said === null || blank(said)) return null;
    // A newline at the end is no line of its own for the count of those left out.
    const cut = cutLines(said.trimEnd(), DETAIL_LIMIT);
    return { input: cut, ...(named?.prose && { prose: true }) };
  }

  /**
   * Which results a call's step keeps: every one, a failure's alone (a read's, whose file the
   * line's path opens), or none (a call shown by its input alone, a skill's, an agent's, a plan's).
   */
  keepsResult(name: string): "all" | "failure" | "none" {
    const kind = this.kindOf(name);
    if (kind === "agent" || kind === "skill" || Object.hasOwn(this.#tools.inputs, name)) {
      return "none";
    }
    if (name === this.#tools.plan?.tool) return "none";
    return kind === "read" ? "failure" : "all";
  }

  /** Whether a call of `name` writes a file and a reply holds it until it ends: no line says it while it runs. */
  holdsWrite(name: string): boolean {
    return this.holds(name) && this.kindOf(name) === "write";
  }

  /** The file a call writes, when its tool is one that writes one; null otherwise. */
  written(name: string, input: Readonly<Record<string, unknown>>): string | null {
    return inputText(this.#tools.writes, name, input);
  }

  /** The path a call names, when its tool is one that names a file; null otherwise. */
  file(name: string, input: Readonly<Record<string, unknown>>): string | null {
    return inputText(this.#tools.files, name, input);
  }

  /** The task a call continues, when its tool is one that continues a task; null otherwise. */
  continued(name: string, input: Readonly<Record<string, unknown>>): string | null {
    const { continuers } = this.#tools;
    const to = Object.hasOwn(continuers, name) ? input[continuers[name] as string] : undefined;
    return typeof to === "string" && to !== "" ? to : null;
  }

  /** The kind of a step of `name`: what it declares, else a write's or a launcher's; null for none. */
  kindOf(name: string): StepKind | null {
    const { kinds, writes } = this.#tools;
    if (Object.hasOwn(kinds, name)) return kinds[name] ?? null;
    if (Object.hasOwn(writes, name)) return "write";
    return this.launches(name) ? "agent" : null;
  }

  /** The sentences the terminal folds finished calls of `name` by (`{n}` the count); null for a tool that declares none. */
  foldWords(name: string): readonly [one: string, many: string] | null {
    const { words } = this.#tools;
    return Object.hasOwn(words, name) ? (words[name] ?? null) : null;
  }

  /**
   * The plan an approval for the plan tool asks for, as the text the agent wrote, without the
   * path of the file it may also name. Null for any other tool, and for an input that holds more
   * or less than the measured shape: Approve hands the agent the whole input, so an input that
   * could hide something behind the plan is shown whole, as any tool's is.
   */
  plan(name: string, input: Readonly<Record<string, unknown>>): string | null {
    const { plan } = this.#tools;
    if (plan === null || name !== plan.tool) return null;
    const text = input[plan.text];
    if (typeof text !== "string" || text.trim() === "") return null;
    return Object.keys(input).every((key) => plan.keys.includes(key)) ? text.trim() : null;
  }

  /**
   * The terminal's view of a finished call of a tool that changes files, from what it did to a
   * file, or null for any other tool and for a call that reports no change. `cwd` is the
   * session's folder.
   */
  preview(name: string, change: FileChange | null, cwd: string | null): Preview | null {
    if (change === null || !Object.hasOwn(this.#tools.previews, name)) return null;
    const path = shown(change.path, cwd);
    if (change.kind === "created") {
      if (change.content === null) return null;
      const lines = splitLines(change.content);
      const width = String(Math.min(lines.length, NEW_FILE_LINES)).length;
      const body = lines
        .map((line, index) => `${String(index + 1).padStart(width)} ${line}`)
        .join("\n");
      return {
        title: `${name}(${path})`,
        summary: `Wrote ${counted(lines.length)} to ${path}`,
        body: cutLines(body, NEW_FILE_LIMIT, { size: len, lines: NEW_FILE_LINES }),
        language: "",
        plain: false,
        record: false,
      };
    }
    if (change.hunks.length === 0) return null;
    const numbered = diff(change.hunks);
    if (numbered === null) return null;
    return {
      title: `${this.#tools.previews[name]}(${path})`,
      summary: change.uncounted ? EDITED_EVERYWHERE : changed(numbered.added, numbered.removed),
      body: numbered.body.join("\n"),
      language: "diff",
      plain: false,
      record: false,
    };
  }
}
