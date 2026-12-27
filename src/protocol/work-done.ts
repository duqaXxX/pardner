/**
 * What a thread did on git and on a code host: the key `done` of its `work` field (code host design of 2026-12-24, 5.4). As every
 * field, a key a reader does not know is skipped, and a known one that does not read refuses the whole item. The words that a later
 * bot may add to (a deed, a state, a review) are read as text.
 */

import { isCount, isRecord } from "./bytes.ts";

export interface WorkDone {
  /** How many commits and items the thread has, those not listed included; `issues` is how many of the items are issues. */
  readonly commits: number;
  readonly items: number;
  readonly issues: number;
  readonly repositories: readonly DoneRepository[];
}

export interface DoneRepository {
  readonly name: string;
  /** The host its `origin` names, which tells two repositories of one name apart; absent for one with no place. */
  readonly domain?: string | undefined;
  /** The words of the code host that serves it; absent for one no host is known to serve. */
  readonly host?: { name: string; change: string; sign: string } | undefined;
  /** The channel's panel serves it: a card of an item or a commit can be asked for. */
  readonly panel?: true | undefined;
  /** With `panel`: the subfolder of the channel's folder it is in, which the request names. */
  readonly subfolder?: string | undefined;
  /** The host refuses to be read: its items are as last read, `at` (milliseconds) when the bot knows. */
  readonly stale?: { at?: number | undefined } | undefined;
  readonly commits: readonly DoneCommit[];
  readonly items: readonly DoneItem[];
}

export interface DoneCommit {
  readonly sha: string;
  readonly subject?: string | undefined;
  readonly branch?: string | undefined;
  /** Milliseconds. */
  readonly time: number;
  readonly pushed?: true | undefined;
  /** The number of its change request. */
  readonly change?: number | undefined;
}

export interface DoneItem {
  /** `change` or `issue`. */
  readonly kind: string;
  readonly number: number;
  /** What the thread did to it: `opened`, `commented`, `merged` and the like. */
  readonly did: readonly string[];
  /** `open`, `closed` or `merged`. */
  readonly state: string;
  readonly title?: string | undefined;
  readonly url?: string | undefined;
  /** A change request the thread opened, or that holds one of its commits. */
  readonly own?: true | undefined;
  /** A change request's head commit, as the host last said: the app tells each outcome of its checks at most once. */
  readonly head?: string | undefined;
  /** `endedAt` (milliseconds): when the newest of them ended, as the host says; absent while one runs or a time is not said. */
  readonly checks?:
    | {
        failing: number;
        pending: number;
        passed: number;
        all: number;
        endedAt?: number | undefined;
      }
    | undefined;
  readonly review?: string | undefined;
  readonly approvals?: number | undefined;
}

/** Ends a read at the first known key that does not read: thrown here alone, caught by `readDone`. */
const unread = (): never => {
  throw new Error("a key that does not read");
};
const record = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : unread());
const text = (v: unknown): string => (typeof v === "string" ? v : unread());
const count = (v: unknown): number => (isCount(v) ? v : unread());
const numbered = (v: unknown): number => count(v) || unread();
const list = <T>(v: unknown, read: (each: unknown) => T): T[] =>
  Array.isArray(v) ? v.map(read) : unread();
/** `{ [key]: read(value) }`, or nothing for a key that is absent. */
const optional = <K extends string, T>(
  from: Record<string, unknown>,
  key: K,
  read: (v: unknown) => T,
): { [key in K]?: T } =>
  from[key] === undefined ? {} : ({ [key]: read(from[key]) } as { [key in K]: T });
/** A flag: anything but true is no word. */
const flag = <K extends string>(from: Record<string, unknown>, key: K): { [key in K]?: true } =>
  from[key] === true ? ({ [key]: true } as { [key in K]: true }) : {};

const hostOf = (v: unknown): NonNullable<DoneRepository["host"]> => {
  const h = record(v);
  return { name: text(h.name), change: text(h.change), sign: text(h.sign) };
};

const staleOf = (v: unknown): NonNullable<DoneRepository["stale"]> =>
  optional(record(v), "at", count);

const commitOf = (v: unknown): DoneCommit => {
  const c = record(v);
  return {
    sha: text(c.sha),
    ...optional(c, "subject", text),
    ...optional(c, "branch", text),
    time: count(c.time),
    ...flag(c, "pushed"),
    ...optional(c, "change", numbered),
  };
};

const checksOf = (v: unknown): NonNullable<DoneItem["checks"]> => {
  const c = record(v);
  return {
    failing: count(c.failing),
    pending: count(c.pending),
    passed: count(c.passed),
    all: count(c.all),
    ...optional(c, "endedAt", count),
  };
};

const itemOf = (v: unknown): DoneItem => {
  const i = record(v);
  return {
    kind: text(i.kind),
    number: numbered(i.number),
    did: list(i.did, text),
    state: text(i.state),
    ...optional(i, "title", text),
    ...optional(i, "url", text),
    ...flag(i, "own"),
    ...optional(i, "head", text),
    ...optional(i, "checks", checksOf),
    ...optional(i, "review", text),
    ...optional(i, "approvals", count),
  };
};

const repositoryOf = (v: unknown): DoneRepository => {
  const r = record(v);
  return {
    name: text(r.name),
    ...optional(r, "domain", text),
    ...optional(r, "host", hostOf),
    ...flag(r, "panel"),
    ...optional(r, "subfolder", text),
    ...optional(r, "stale", staleOf),
    commits: list(r.commits, commitOf),
    items: list(r.items, itemOf),
  };
};

/** The value of a `done` key, its known keys alone, or `undefined` when it does not read. */
export function readDone(v: unknown): WorkDone | undefined {
  try {
    const d = record(v);
    return {
      commits: count(d.commits),
      items: count(d.items),
      issues: count(d.issues),
      repositories: list(d.repositories, repositoryOf),
    };
  } catch {
    return undefined;
  }
}
