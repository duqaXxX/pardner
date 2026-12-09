/**
 * A request of the bot's as the cards read it (requests design 2.1): the core's `OwnerRequest` without its ids, decoded once from the kind 9
 * body's JSON. A request this device cannot read, or of a type it does not know, decodes to `undefined` and gets no controls.
 */
import { type Hex, isRecord, parseObject, readHex, refOfKey } from "./ids.ts";
import type { Message } from "./message.ts";

/** One model of a setup request, with the effort levels it takes. */
export interface SetupModel {
  /** What the answer names the model by. */
  readonly value: string;
  /** Whether the entry stands for whichever model the agent picks when none is chosen. */
  readonly isDefault: boolean;
  readonly displayName: string;
  readonly supportsEffort: boolean;
  readonly supportedEffortLevels: readonly string[];
}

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
      readonly is: "setup";
      readonly models: readonly SetupModel[];
      /** The levels offered when no model is. */
      readonly efforts: readonly string[];
      readonly bypassOffered: boolean;
      /** What a setup's controls hold: a model and an effort by value (`default` leaves them to the agent), and bypass. */
      readonly selection: {
        readonly model: string;
        readonly effort: string;
        readonly bypass: boolean;
      };
    }
  | {
      readonly is: "permission";
      readonly toolName: string;
      /** The tool's input as indented JSON with its keys sorted, ready to draw. */
      readonly input: string;
      readonly title?: string;
      readonly description?: string;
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

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
const optional = <K extends string>(key: K, value: unknown) =>
  (typeof value === "string" ? { [key]: value } : {}) as { [P in K]?: string };

/**
 * The order Foundation's `.sortedKeys` gives keys (`OwnerRequest.swift:92`), which is a collation and not the code units: digits compare as numbers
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
 * Indented JSON with the keys in Foundation's order, as the terminal's reader writes it: ` : ` after a key, and an empty list or object as two
 * line ends. Numbers are written as JavaScript writes them (`0.1`), where Foundation writes 17 digits (`0.10000000000000001`): the bot's own text.
 */
export function indented(value: unknown, depth = 0): string {
  const inner = "  ".repeat(depth + 1);
  const close = "  ".repeat(depth);
  const wrap = (open: string, end: string, lines: string[]) =>
    lines.length === 0
      ? `${open}\n\n${close}${end}`
      : `${open}\n${inner}${lines.join(`,\n${inner}`)}\n${close}${end}`;
  if (Array.isArray(value))
    return wrap(
      "[",
      "]",
      value.map((item) => indented(item, depth + 1)),
    );
  if (isRecord(value))
    return wrap(
      "{",
      "}",
      Object.keys(value)
        .sort(compareKeys)
        .map((key) => `${JSON.stringify(key)} : ${indented(value[key], depth + 1)}`),
    );
  return JSON.stringify(value);
}

/** The request of a kind 9 body (`{request, title}`), or `undefined` when it does not read as one of the six types or nests past what the system's JSON reader takes. */
export function readOwnerRequest(json: string): OwnerRequest | undefined {
  const body = parseObject(json);
  try {
    return decode(body);
  } catch {
    // Reached by no body tried: one of a whole frame (1 MiB) nested 509 levels writes an input text of 0.49 billion characters (measured), near the
    // longest string the engine makes (0.54 billion), and a `RangeError` there is a request that cannot be drawn.
    return undefined;
  }
}

function decode(body: Record<string, unknown> | undefined): OwnerRequest | undefined {
  const r = body?.request;
  if (!isRecord(r) || typeof r.type !== "string") return undefined;
  switch (r.type) {
    case "setup": {
      const { models, selection } = r;
      const efforts = strings(r.efforts);
      if (
        !Array.isArray(models) ||
        !efforts ||
        typeof r.bypassOffered !== "boolean" ||
        !isRecord(selection)
      )
        return undefined;
      if (
        typeof selection.model !== "string" ||
        typeof selection.effort !== "string" ||
        typeof selection.bypass !== "boolean"
      )
        return undefined;
      const listed: SetupModel[] = [];
      for (const m of models) {
        const levels = isRecord(m) ? strings(m.supportedEffortLevels) : undefined;
        if (
          !isRecord(m) ||
          typeof m.value !== "string" ||
          typeof m.displayName !== "string" ||
          !levels
        )
          return undefined;
        listed.push({
          value: m.value,
          isDefault: m.isDefault === true,
          displayName: m.displayName,
          supportsEffort: m.supportsEffort === true,
          supportedEffortLevels: levels,
        });
      }
      return {
        is: "setup",
        models: listed,
        efforts,
        bypassOffered: r.bypassOffered,
        selection: { model: selection.model, effort: selection.effort, bypass: selection.bypass },
      };
    }
    case "permission":
      if (typeof r.toolName !== "string" || !isRecord(r.input)) return undefined;
      return {
        is: "permission",
        toolName: r.toolName,
        input: indented(r.input),
        ...optional("title", r.title),
        ...optional("description", r.description),
        ...optional("plan", r.plan),
      };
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

/** The request a kind 9 message carries, once decoded. */
export function ownerRequestOf(message: Message): OwnerRequest | undefined {
  return message.body.is === "request" ? readOwnerRequest(message.body.json) : undefined;
}
