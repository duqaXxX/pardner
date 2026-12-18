/**
 * What a bot says of its own state (paged-history design 4.8): its account's usage, kind 18, in
 * the person's space; and one channel's setup, defaults and threads at work, kind 8, in the channel.
 * The codecs of their contents and the rule of which usage a device shows. A field a codec does not
 * know is ignored, so that a later version's item still reads; a known field that does not read
 * refuses the whole item (crypto.md 9).
 */

import { Latest } from "./latest.ts";
import { KIND_USAGE } from "./messages.ts";
import { folderText, text } from "./profile.ts";
import { fail, ok, type Result } from "./result.ts";

/** One limit of the account: how much of it is used, and when it resets (milliseconds since the epoch), `null` when the agent does not say. */
export interface UsageWindow {
  percent: number;
  resetsAt: number | null;
}

/** The account's usage (kind 18): the limits and the cost, `at` being when the limits were read, or when the cost was noted for an account with none. */
export interface Usage {
  at: number;
  session: UsageWindow | null;
  week: UsageWindow | null;
  /** The estimated cost of a session of an account with no plan, in dollars. */
  cost?: number | undefined;
}

/** The words of the bind check (`ChannelBind.state`): whether a session can start in the folder. */
export const BIND_STATES = ["usable", "untrusted", "missing", "unreadable"] as const;
export type BindState = (typeof BIND_STATES)[number];

/** What a channel's next thread starts with (the defaults word's answer). */
export interface StateDefaults {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  /** Only beside the mode bypass: new threads plan first, and run in bypass once the plan is approved. Written only when true; a reader that does not know the key shows bypass. */
  plan?: true | undefined;
  /** The agent's model name for the advisor; absent for off. A reader that does not know the key shows none. */
  advisor?: string | undefined;
}

/**
 * The defaults as the bot keeps them, plan and bypass two switches (`mode` plan with `bypass`), in the shape the kind 8 and the
 * answer to a channel's word carry: plan with bypass is the mode bypass with `plan`, so that a reader that does not know `plan`
 * shows bypass.
 */
export function wireDefaults(d: {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  bypass?: true | undefined;
  advisor?: string | undefined;
}): StateDefaults {
  const both = d.mode === "plan" && d.bypass === true;
  return {
    model: d.model,
    effort: d.effort,
    mode: both ? "bypass" : d.mode,
    ...(both && { plan: true }),
    ...(d.advisor !== undefined && { advisor: d.advisor }),
  };
}

/** What a thread starts with, in the bot's own shape, plan and bypass two switches: `wireDefaults`'s input and `startOf`'s output. */
export interface ThreadStart {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  /** Only with `mode` plan: bypass follows the plan's approval. */
  bypass?: true;
  advisor?: string;
}

/** The inverse of `wireDefaults`: mode `bypass` with `plan` is mode `plan` with `bypass`; every other mode stays as it is. */
export function startOf(d: StateDefaults): ThreadStart {
  const both = d.mode === "bypass" && d.plan === true;
  return {
    model: d.model,
    effort: d.effort,
    mode: both ? "plan" : d.mode,
    ...(both && { bypass: true as const }),
    ...(d.advisor !== undefined && { advisor: d.advisor }),
  };
}

/** A thread's root, by its sender (64 lowercase hex digits) and name (32). */
export interface WorkingRoot {
  sender: string;
  name: string;
}

/** A conversation channel as its bot holds it: the folder, whether a session can start there, the defaults, and the roots of the threads working beyond a prompt's own turn. */
export interface ChannelState {
  folder: string;
  state: BindState;
  defaults: StateDefaults;
  working: WorkingRoot[];
  /** The bot removed the channel's folder (`/unbind`): `folder` is the last one. Written only when true; a reader that does not know the field shows the channel as bound. */
  unbound?: boolean;
  /** The channel's folder, or a repository in a direct subfolder of a folder in none, has a GitHub remote, for the app's GitHub tab. Written only when true; a reader that does not know the field shows no tab. */
  github?: boolean;
}

/** The most roots a state names; a bot with more at work names the first of the sorted list. */
export const MAX_WORKING = 64;
const MODES: readonly unknown[] = ["normal", "plan", "bypass"];
const SENDER = /^[0-9a-f]{64}$/;
const NAME = /^[0-9a-f]{32}$/;
const MAX_PERCENT = 1_000;
const MAX_COST = 1_000_000_000;

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const parse = (content: string): Record<string, unknown> | undefined => {
  try {
    const json: unknown = JSON.parse(content);
    return record(json) ? json : undefined;
  } catch {
    return undefined;
  }
};
const instant = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** A limit as `readUsage` takes it: `undefined` when it does not read, `null` for none. */
function readWindow(v: unknown): UsageWindow | null | undefined {
  if (v === null || v === undefined) return null;
  if (!record(v)) return undefined;
  const { percent, resetsAt } = v;
  if (typeof percent !== "number" || !(percent >= 0 && percent <= MAX_PERCENT)) return undefined;
  if (resetsAt !== null && resetsAt !== undefined && !instant(resetsAt)) return undefined;
  return { percent, resetsAt: resetsAt ?? null };
}

/** The usage of a message's content (4.8 item 1), or `bad-input`. */
export function readUsage(content: string): Result<Usage> {
  const json = parse(content);
  if (!json || !instant(json.at)) return fail("bad-input");
  const session = readWindow(json.session);
  const week = readWindow(json.week);
  if (session === undefined || week === undefined) return fail("bad-input");
  const usage: Usage = { at: json.at, session, week };
  if ("cost" in json) {
    const { cost } = json;
    if (typeof cost !== "number" || !(cost >= 0 && cost <= MAX_COST)) return fail("bad-input");
    usage.cost = cost;
  }
  return ok(usage);
}

/** The content of a usage; one `readUsage` would refuse throws. */
export function encodeUsage(u: Usage): string {
  const window = (w: UsageWindow | null) => w && { percent: w.percent, resetsAt: w.resetsAt };
  const content = JSON.stringify({
    at: u.at,
    session: window(u.session),
    week: window(u.week),
    ...(u.cost !== undefined && { cost: u.cost }),
  });
  if (!readUsage(content).ok) throw new RangeError("a usage readUsage refuses");
  return content;
}

/** Which usage a device shows for each bot: its newest kind 18 that reads (`Latest`). */
export class Usages extends Latest<Usage> {
  constructor() {
    super(KIND_USAGE, (content) => {
      const read = readUsage(content);
      return read.ok ? read.value : undefined;
    });
  }
}

/**
 * The defaults of a kind 8 or the start of a prompt (one shape): `plan` is true beside bypass or absent; an optional text: absent is
 * off, a key of another type or length refuses the whole value (crypto.md 9); `undefined` when it does not read.
 */
export const defaultsOf = (v: unknown): StateDefaults | undefined =>
  record(v) &&
  text(v.model, 1, 128) &&
  text(v.effort, 1, 32) &&
  MODES.includes(v.mode) &&
  (v.plan === undefined || (v.plan === true && v.mode === "bypass")) &&
  (v.advisor === undefined || text(v.advisor, 1, 128))
    ? {
        model: v.model,
        effort: v.effort,
        mode: v.mode as StateDefaults["mode"],
        ...(v.plan === true && { plan: true }),
        ...(v.advisor !== undefined && { advisor: v.advisor }),
      }
    : undefined;

const readRoot = (v: unknown): WorkingRoot | undefined =>
  record(v) && typeof v.sender === "string" && typeof v.name === "string"
    ? SENDER.test(v.sender) && NAME.test(v.name)
      ? { sender: v.sender, name: v.name }
      : undefined
    : undefined;

/** The roots of `working` that read, without repeats, in order, the first `MAX_WORKING`: what a bot writes, so that one bad entry never makes the whole state unreadable. */
export function readableWorking(working: readonly WorkingRoot[]): WorkingRoot[] {
  const kept = new Map<string, WorkingRoot>();
  for (const root of working) {
    const read = readRoot(root);
    if (read) kept.set(read.sender + read.name, read);
  }
  return [...kept.values()]
    .sort((a, b) => (a.sender + a.name < b.sender + b.name ? -1 : 1))
    .slice(0, MAX_WORKING);
}

/** A channel's state from a message's content (4.8 item 2), or `bad-input`. */
export function readState(content: string): Result<ChannelState> {
  const json = parse(content);
  if (!json || !folderText(json.folder)) return fail("bad-input");
  const defaults = defaultsOf(json.defaults);
  const word = BIND_STATES.find((s) => s === json.state);
  const list = json.working;
  if (!defaults || !word || !Array.isArray(list) || list.length > MAX_WORKING)
    return fail("bad-input");
  // An optional JSON boolean: `1` and `0` are no boolean here, whatever a platform's reader makes of them (crypto.md 9).
  for (const flag of [json.unbound, json.github])
    if (flag !== undefined && typeof flag !== "boolean") return fail("bad-input");
  const roots = list.map(readRoot);
  if (!roots.every((r) => r !== undefined)) return fail("bad-input");
  return ok({
    folder: json.folder,
    state: word,
    defaults,
    working: readableWorking(roots),
    ...(json.unbound === true && { unbound: true }),
    ...(json.github === true && { github: true }),
  });
}

/** The content of a channel's state, its roots sorted so that the same set is one string; one `readState` would refuse throws. */
export function encodeState(s: ChannelState): string {
  const { folder, state, defaults: d } = s;
  const content = JSON.stringify({
    folder,
    state,
    defaults: {
      model: d.model,
      effort: d.effort,
      mode: d.mode,
      ...(d.plan === true && { plan: true }),
      ...(d.advisor !== undefined && { advisor: d.advisor }),
    },
    working: readableWorking(s.working).map((r) => ({ sender: r.sender, name: r.name })),
    ...(s.unbound === true && { unbound: true }),
    ...(s.github === true && { github: true }),
  });
  if (!readState(content).ok) throw new RangeError("a state readState refuses");
  return content;
}
