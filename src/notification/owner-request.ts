/**
 * A request of the bot's as the cards and the notifications read it (requests design 2.1): the core's `OwnerRequest` without its ids,
 * decoded once from the kind 9 body's JSON. A request this device cannot read, or of a type it does not know, decodes to `undefined` and
 * gets no controls.
 */
import { isRecord, parseObject } from "../values.ts";
import { type Hex, readHex, refOfKey } from "./ids.ts";
import { subjectOf, type ToolSubject } from "./subject.ts";

/** The thread of the session at work that a hold names (`other`): its channel and its root, as the app keys a thread. */
export interface BusyThread {
  readonly channel: Hex;
  readonly key: string;
}

export interface RequestOption {
  readonly label: string;
  readonly description?: string;
  readonly preview?: string;
}

export interface RequestQuestion {
  readonly header: string;
  /** The question, which also names it in the answer. */
  readonly text: string;
  readonly multiSelect: boolean;
  readonly options: readonly RequestOption[];
}

export type OwnerRequest =
  | {
      readonly is: "permission";
      readonly toolName: string;
      /** The tool's input as indented JSON with its keys sorted, ready to draw. */
      readonly input: string;
      readonly title?: string;
      readonly description?: string;
      /** The input that is shown; null when the request names none. */
      readonly subject: ToolSubject | null;
      /** The plan a plan approval asks for, drawn in place of the input. */
      readonly plan?: string;
    }
  | { readonly is: "question"; readonly questions: readonly RequestQuestion[] }
  | { readonly is: "shell"; readonly command: string; readonly folder: string }
  /** `other` is absent when the bot's `other` does not read as a channel and a thread of the relay. */
  | { readonly is: "hold"; readonly link: string; readonly other?: BusyThread }
  | {
      readonly is: "terminal";
      readonly state: string;
      readonly running?: string;
      readonly command?: string;
    };

/**
 * What a bot from before it named the subject leaves to its reader: the two inputs read then. Only for a request with no `subject`
 * field; any newer bot writes one, null when it names none.
 */
const OLDER = [
  { key: "command", is: "command", quiet: ["description", "timeout"] },
  { key: "file_path", is: "file", quiet: ["offset", "limit"] },
] as const;

/** The `subject` field as written; nothing for a null or for any other shape, which names no input. */
function readSubject(value: unknown): ToolSubject | undefined {
  if (!isRecord(value)) return undefined;
  const { key, is, quiet } = value;
  if (typeof key !== "string" || (is !== "file" && is !== "command")) return undefined;
  if (!Array.isArray(quiet) || !quiet.every((name) => typeof name === "string")) return undefined;
  return { key, is, quiet };
}

/** The input a permission shows: the one the bot named, when the input holds it as text. */
function shownSubject(field: unknown, input: Record<string, unknown>): ToolSubject | null {
  if (field === undefined) return subjectOf(OLDER, input);
  const named = readSubject(field);
  return named ? subjectOf([named], input) : null;
}

const optional = <K extends string>(key: K, value: unknown) =>
  (typeof value === "string" ? { [key]: value } : {}) as { [P in K]?: string };

/**
 * The order Foundation's `.sortedKeys` gives keys, which is a collation and not the code units: digits compare as numbers
 * (`item2` before `item10`), a lower case letter comes before its capital, an accent after its letter, punctuation before digits. `Intl.Collator`
 * with `numeric` matches it on every list measured on 2026-12-07 (2,000 random lists of ASCII, accented Latin and emoji, and the hand lists of the
 * test); a random list that mixed accented Latin letters with a Greek capital differed. Two keys it calls equal are told apart as Foundation tells equal numbers apart (`x1` before `x01`,
 * the digit runs counted in order), then by code unit, where Foundation folds canonically equivalent keys into one.
 */
const KEY_ORDER = new Intl.Collator("en", { numeric: true });

/** The lengths of the runs of digits of `key`, in order. */
const digitRuns = (key: string): number[] =>
  (key.match(/\p{Nd}+/gu) ?? []).map((run) => run.length);

function compareKeys(a: string, b: string): number {
  const order = KEY_ORDER.compare(a, b);
  if (order !== 0) return order;
  const [x, y] = [digitRuns(a), digitRuns(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++)
    if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The most characters a request's input is written in. A request is at most one frame (1 MiB) and a flat input is about its own size,
 * but nesting multiplies it: one frame nested 509 levels writes 0.49 billion characters (measured), so none is written past this.
 */
const MAX_INDENTED = 2 * 1024 * 1024;

/** Thrown inside `indented` once the text would pass its limit. */
class TooLong extends Error {}

/**
 * Indented JSON with the keys in Foundation's order, as the terminal's reader writes it: ` : ` after a key, and an empty list or object as two
 * line ends. Numbers are written as JavaScript writes them (`0.1`), where Foundation writes 17 digits (`0.10000000000000001`): the bot's own text.
 * `undefined` when the text would be longer than `limit` characters: it is counted as it is written, so a value that nests wide never builds.
 * The cap counts the text before marking: `shown` writes hidden and control code points as numbers, so the text a card draws may run longer.
 */
export function indented(value: unknown, limit = MAX_INDENTED): string | undefined {
  let left = limit;
  const spend = (length: number) => {
    left -= length;
    if (left < 0) throw new TooLong();
  };
  const write = (item: unknown, depth: number): string => {
    const inner = "  ".repeat(depth + 1);
    const close = "  ".repeat(depth);
    const wrap = (open: string, end: string, lines: string[]) => {
      if (lines.length === 0) {
        spend(open.length + 2 + close.length + end.length);
        return `${open}\n\n${close}${end}`;
      }
      // What the lines are joined with, and what stands around them; the lines' own text was spent as each was written.
      spend(
        open.length +
          1 +
          inner.length +
          (lines.length - 1) * (2 + inner.length) +
          1 +
          close.length +
          end.length,
      );
      return `${open}\n${inner}${lines.join(`,\n${inner}`)}\n${close}${end}`;
    };
    if (Array.isArray(item))
      return wrap(
        "[",
        "]",
        item.map((entry) => write(entry, depth + 1)),
      );
    if (isRecord(item))
      return wrap(
        "{",
        "}",
        Object.keys(item)
          .sort(compareKeys)
          .map((key) => {
            const name = `${JSON.stringify(key)} : `;
            spend(name.length);
            return `${name}${write(item[key], depth + 1)}`;
          }),
      );
    const leaf = JSON.stringify(item);
    spend(leaf.length);
    return leaf;
  };
  try {
    return write(value, 0);
  } catch (error) {
    if (error instanceof TooLong) return undefined;
    throw error;
  }
}

/** The request of a kind 9 body (`{request, title}`), or `undefined` when it does not read as one of the five types or nests past what the system's JSON reader takes. */
export function readOwnerRequest(json: string, limit = MAX_INDENTED): OwnerRequest | undefined {
  const body = parseObject(json);
  try {
    return decode(body, limit);
  } catch {
    // Reached by no body tried: the input's text is bounded (`MAX_INDENTED`) and the nesting is refused by `parseObject`; an engine limit
    // met all the same is a request that cannot be drawn.
    return undefined;
  }
}

function decode(
  body: Record<string, unknown> | undefined,
  limit: number,
): OwnerRequest | undefined {
  const r = body?.request;
  if (!isRecord(r) || typeof r.type !== "string") return undefined;
  switch (r.type) {
    case "permission": {
      if (typeof r.toolName !== "string" || !isRecord(r.input)) return undefined;
      // An input too long to write is a request that cannot be drawn: it has no controls, never an Allow beside a cut text.
      const input = indented(r.input, limit);
      if (input === undefined) return undefined;
      return {
        is: "permission",
        toolName: r.toolName,
        input,
        subject: shownSubject(r.subject, r.input),
        ...optional("title", r.title),
        ...optional("description", r.description),
        ...optional("plan", r.plan),
      };
    }
    case "question": {
      if (!Array.isArray(r.questions)) return undefined;
      const questions: RequestQuestion[] = [];
      for (const q of r.questions) {
        if (!isRecord(q) || typeof q.text !== "string" || !Array.isArray(q.options))
          return undefined;
        const options: RequestOption[] = [];
        for (const o of q.options) {
          if (!isRecord(o) || typeof o.label !== "string") return undefined;
          options.push({
            label: o.label,
            ...optional("description", o.description),
            ...optional("preview", o.preview),
          });
        }
        questions.push({
          header: typeof q.header === "string" ? q.header : "",
          text: q.text,
          multiSelect: q.multiSelect === true,
          options,
        });
      }
      return { is: "question", questions };
    }
    case "shell":
      return typeof r.command === "string" && typeof r.folder === "string"
        ? { is: "shell", command: r.command, folder: r.folder }
        : undefined;
    case "hold": {
      if (typeof r.link !== "string") return undefined;
      const channel = isRecord(r.other) ? readHex(r.other.channel, 32) : undefined;
      const thread = isRecord(r.other) ? r.other.thread : undefined;
      const key = typeof thread === "string" && refOfKey(thread) ? thread : undefined;
      return {
        is: "hold",
        link: r.link,
        ...(channel !== undefined && key !== undefined && { other: { channel, key } }),
      };
    }
    case "terminal":
      return typeof r.state === "string"
        ? {
            is: "terminal",
            state: r.state,
            ...optional("running", r.running),
            ...optional("command", r.command),
          }
        : undefined;
    default:
      return undefined;
  }
}

const AT_WORK = "Another session is working in this folder";

/** What a held message waits on: the session at work in the same folder, by its title as drawn when the device knows it. */
export const heldWords = (title: string | undefined): string =>
  title ? `${AT_WORK}: ${title}` : `${AT_WORK}.`;
