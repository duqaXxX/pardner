/**
 * What a bot says of its own state (paged-history design 4.8): its account's usage, the table's `usage` row, in
 * the person's space; and one channel's setup, defaults and threads at work, the `channel` row, in the channel.
 * The types of the two contents come from the field table (`table.ts`, rows `usage` and `channel`), which reads and
 * writes them by the types and the rules of their parts, written here (which usage a device shows: `usages.ts`). A step is
 * a passing word on a row, so what of it does not read is left out.
 */

import { isCount, isRecord } from "./bytes.ts";
import { folderText, text } from "./name-rule.ts";
import type { Content } from "./table.ts";

/** One limit of the account: how much of it is used, and when it resets (milliseconds since the epoch), `null` when the agent does not say. */
export interface UsageWindow {
  percent: number;
  resetsAt: number | null;
}

/**
 * The account's usage (the table's `usage` row): the limits and the cost, `at` being when the limits were read, or
 * when the cost was noted for an account with none. `cost` is the estimated cost of a session of an account with no plan, in
 * dollars.
 */
export type Usage = Content<"usage">;

/** The words of the bind check (`ChannelBind.state`): whether a session can start in the folder. */
export const BIND_STATES = ["usable", "untrusted", "missing", "unreadable"] as const;
export type BindState = (typeof BIND_STATES)[number];

/** The folder a bot's answer to `/bind` says the channel is bound to, and whether the bot can use it (channel folder design, 1). */
export interface Bind {
  readonly folder: string;
  readonly state: BindState;
  /** Whether the bind took effect (true), or the reply only carries the stored folder (false). */
  readonly applied?: boolean;
}

/** The `bind` of an answer of the bot's; `undefined` unless it is an object with a folder and one of the four states. */
export function readBind(value: unknown): Bind | undefined {
  if (!isRecord(value) || typeof value.folder !== "string") return undefined;
  const state = BIND_STATES.find((known) => known === value.state);
  if (!state) return undefined;
  // Only a JSON boolean is `applied`: any other value is skipped alone.
  return {
    folder: value.folder,
    state,
    ...(typeof value.applied === "boolean" && { applied: value.applied }),
  };
}

/** Whether `plan` stands beside `mode`: it is absent, or said true beside the mode bypass. */
export const planBeside = (plan: unknown, mode: unknown): boolean =>
  plan === undefined || (plan === true && mode === "bypass");

/** What a channel's next thread starts with (the defaults word's answer). */
export interface StateDefaults {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  /** Only beside the mode bypass: new threads plan first, and run in bypass once the plan is approved. Written only when true; a reader that does not know the key shows bypass. */
  plan?: true | undefined;
}

/**
 * The defaults as the bot keeps them, plan and bypass two switches (`mode` plan with `bypass`), in the shape the channel's state and the
 * answer to a channel's word carry: plan with bypass is the mode bypass with `plan`, so that a reader that does not know `plan`
 * shows bypass.
 */
export function wireDefaults(d: {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  bypass?: true | undefined;
}): StateDefaults {
  const both = d.mode === "plan" && d.bypass === true;
  return {
    model: d.model,
    effort: d.effort,
    mode: both ? "bypass" : d.mode,
    ...(both && { plan: true }),
  };
}

/** What a thread starts with, in the bot's own shape, plan and bypass two switches: `wireDefaults`'s input and `startOf`'s output. */
export interface ThreadStart {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  /** Only with `mode` plan: bypass follows the plan's approval. */
  bypass?: true;
}

/** The inverse of `wireDefaults`: mode `bypass` with `plan` is mode `plan` with `bypass`; every other mode stays as it is. */
export function startOf(d: StateDefaults): ThreadStart {
  const both = d.mode === "bypass" && d.plan === true;
  return {
    model: d.model,
    effort: d.effort,
    mode: both ? "plan" : d.mode,
    ...(both && { bypass: true as const }),
  };
}

/** A thread's root, by its sender (64 lowercase hex digits) and name (32). */
export interface WorkingRoot {
  sender: string;
  name: string;
}

/** The file a thread writes now: its root, the file and since when, by the bot's clock in milliseconds since the epoch. */
export interface ThreadStep extends WorkingRoot {
  path: string;
  at: number;
}

/**
 * A conversation channel as its bot holds it (the table's `channel` row): the folder, whether a session can start there, the
 * defaults, and the roots of the threads working beyond a prompt's own turn. Each field below is written only when it says
 * something, and a reader that does not know it shows nothing of it:
 * - `steps`: the files the threads write now, for calls no line says until they end;
 * - `unbound`: the bot removed the channel's folder (`/unbind`), `folder` being the last one; without it the channel shows as bound;
 * - `github`: the folder, or a repository in a direct subfolder of a folder in none, has a GitHub remote, for the app's GitHub view;
 * - `repository`: the folder, or a repository in a direct subfolder of a folder in none, is in a trusted repository whose
 *   `origin` no code host knows, or that has none: the app shows its commits, and `github` stays false so an older app shows no
 *   GitHub icon.
 */
export type ChannelState = Content<"channel">;

/** The most roots a state names; a bot with more at work names the first of the sorted list. */
export const MAX_WORKING = 64;
export const MODES = ["normal", "plan", "bypass"] as const;
const SENDER = /^[0-9a-f]{64}$/;
const NAME = /^[0-9a-f]{32}$/;
const MAX_PERCENT = 1_000;
export const MAX_COST = 1_000_000_000;

/** What a thread runs with, as a turn-end carries it: `mode` is the one in force, `bypass` the thread's switch (in plan, what follows the approval), `runs` the name of the mode in force. */
export interface FieldSettings {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  bypass: boolean;
  /** Plan stays in a new process of the agent; written only when true. */
  planStays?: true | undefined;
  /** The name of the mode in force, 1 to 64 characters (code points); absent from a bot that does not say it. */
  runs?: string | undefined;
}

const MAX_RUNS = 64;
const filled = (v: unknown): v is string => typeof v === "string" && v !== "";
/** A name of the mode in force (`FieldSettings.runs`): 1 to 64 code points. */
const isRuns = (v: unknown): v is string =>
  // A code point is one or two UTF-16 units: a longer string is refused before it is split.
  filled(v) && v.length <= 2 * MAX_RUNS && [...v].length <= MAX_RUNS;

/** The settings `v` holds, as a settings slot or a line of the bot's carries them, or `undefined`: an unknown key is skipped. */
export function settingsOf(v: unknown): FieldSettings | undefined {
  if (!isRecord(v)) return undefined;
  const { model, effort, mode, bypass, planStays, runs } = v;
  if (
    !filled(model) ||
    !filled(effort) ||
    !(MODES as readonly unknown[]).includes(mode) ||
    typeof bypass !== "boolean"
  )
    return undefined;
  if (runs !== undefined && !isRuns(runs)) return undefined;
  return {
    model,
    effort,
    mode: mode as FieldSettings["mode"],
    bypass,
    ...(planStays === true && { planStays }), // as the bot reads it: anything but true is no word
    ...(runs !== undefined && { runs }),
  };
}

/** A limit of a usage: `undefined` when it does not read, `null` for none. */
export function readWindow(v: unknown): UsageWindow | null | undefined {
  if (v === null || v === undefined) return null;
  if (!isRecord(v)) return undefined;
  const { percent, resetsAt } = v;
  if (typeof percent !== "number" || !(percent >= 0 && percent <= MAX_PERCENT)) return undefined;
  if (resetsAt !== null && resetsAt !== undefined && !isCount(resetsAt)) return undefined;
  return { percent, resetsAt: resetsAt ?? null };
}

/**
 * The defaults of a channel's state or the start of a prompt (one shape): `plan` stands as `planBeside` says; an optional text: absent is
 * off, a key of another type or length refuses the whole value (crypto.md 9); `undefined` when it does not read.
 */
export const defaultsOf = (v: unknown): StateDefaults | undefined =>
  isRecord(v) &&
  text(v.model, 1, 128) &&
  text(v.effort, 1, 32) &&
  (MODES as readonly unknown[]).includes(v.mode) &&
  planBeside(v.plan, v.mode)
    ? {
        model: v.model,
        effort: v.effort,
        mode: v.mode as StateDefaults["mode"],
        ...(v.plan === true && { plan: true }),
      }
    : undefined;

const readRoot = (v: unknown): WorkingRoot | undefined =>
  isRecord(v) && typeof v.sender === "string" && typeof v.name === "string"
    ? SENDER.test(v.sender) && NAME.test(v.name)
      ? { sender: v.sender, name: v.name }
      : undefined
    : undefined;

const readStep = (v: unknown): ThreadStep | undefined => {
  const root = readRoot(v);
  if (root === undefined) return undefined;
  const { path, at } = v as Record<string, unknown>;
  return folderText(path) && isCount(at) ? { ...root, path, at } : undefined;
};

/** The entries of `list` that `read`, one a root (the last), in the roots' order, the first `MAX_WORKING`. */
function byRoot<T extends WorkingRoot>(
  list: readonly unknown[],
  read: (v: unknown) => T | undefined,
): T[] {
  const kept = new Map<string, T>();
  for (const entry of list) {
    const one = read(entry);
    if (one) kept.set(one.sender + one.name, one);
  }
  return [...kept.values()]
    .sort((a, b) => (a.sender + a.name < b.sender + b.name ? -1 : 1))
    .slice(0, MAX_WORKING);
}

/** The roots of `working` that read, without repeats, in order, the first `MAX_WORKING`: what a bot writes, so that one bad entry never makes the whole state unreadable. */
export function readableWorking(working: readonly WorkingRoot[]): WorkingRoot[] {
  return byRoot(working, readRoot);
}

/** The steps of a state that read, by the same rule, for the reader and the writer alike; none for what is no list. */
export const readableSteps = (steps: unknown): ThreadStep[] =>
  Array.isArray(steps) ? byRoot(steps, readStep) : [];

/** The roots a state's `working` reads as, or `undefined`: no list, more than `MAX_WORKING`, or a root that does not read. */
export function readWorking(working: unknown): WorkingRoot[] | undefined {
  if (!Array.isArray(working) || working.length > MAX_WORKING) return undefined;
  const roots = working.map(readRoot);
  return roots.every((r) => r !== undefined) ? readableWorking(roots) : undefined;
}
