/**
 * What the app reads of the bot's two answers: `updates.json` and `update.json` (`UpdatesPanel` and `UpdateAnswer` of
 * `src/chat/seam.ts`, `docs/setup/updating.md`, "The Updates panel"). A field that does not read refuses the whole answer (but `declaration`, which reads as `unknown`), a sentence
 * longer than the host contract takes is cut, and a relay that does not read is left out of the list.
 */
import { type Hex, isRecord, readHex } from "../shared/reading/ids.ts";

const MOST_RELAYS = 64;
const MOST_ROWS = 256;
const MOST_SENTENCE = 2000;
const MOST_CLAUSE = 500;

/** Why a bot cannot be updated from the app; `by-hand` and `by-hand-unlisted` are a copy that runs a relay, which is updated by hand. */
export type BlockedKind = "outside" | "not-a-service" | "by-hand" | "by-hand-unlisted";
const BLOCKED_KINDS: readonly unknown[] = [
  "outside",
  "not-a-service",
  "by-hand",
  "by-hand-unlisted",
];

export type UpdatesPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "installing"; readonly version: string }
  | { readonly kind: "restarting"; readonly version: string; readonly note: string | null }
  | { readonly kind: "failed"; readonly version: string; readonly text: string };

/** The parts of Pardner that work together: this app, a bot and the relay between them. */
export const PART_NAMES = ["app", "bot", "relay"] as const;
export type PartName = (typeof PART_NAMES)[number];

/** For each part, the oldest version of each other part that it works with; what is not there has no minimum. */
export type Requires = { readonly [part in PartName]?: { readonly [other in PartName]?: string } };

/**
 * What the newer version declares it needs of the other parts (`Declaration` of `src/requires.ts`), with the version it was read for: `none`
 * declared, `declared` with minimums, or `unknown` when the bot could not read it or the answer's field does not read.
 */
export type Declared = { readonly version: string } & (
  | { readonly kind: "declared"; readonly requires: Requires }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" }
);

export interface UpdatesState {
  readonly installed: string;
  readonly newer: string | null;
  readonly checkedAt: number | null;
  readonly checkFailure: string | null;
  readonly phase: UpdatesPhase;
  readonly blocked: { readonly kind: BlockedKind; readonly text: string } | null;
  readonly build: string | null;
  readonly relays: readonly { name: string; version: string }[];
  /** None for a bot older than the field. */
  readonly declaration?: Declared;
  /** What runs in the bot now; none with nothing running, and for a bot older than the field. */
  readonly work?: Work;
}

/** A thread whose work an update's restart would cut or wait for. */
export interface WorkRow {
  readonly channel: Hex;
  readonly thread: string;
  readonly title: string;
  readonly hold: string;
  readonly call?: string;
}

export interface Work {
  readonly rows: readonly WorkRow[];
  /** The rows past the limit, which are only counted. */
  readonly more?: number;
  /** The messages in a queue, which the restart drops. */
  readonly unsent?: number;
}

export type UpdateOutcome =
  | { readonly kind: "started" }
  | { readonly kind: "stale" }
  | { readonly kind: "refused"; readonly why: string; readonly text: string };

export interface UpdateState extends UpdatesState {
  readonly outcome: UpdateOutcome;
}

const cut = (value: string, most: number) => value.slice(0, most);
const sentence = (value: unknown, most: number): string | undefined =>
  typeof value === "string" ? cut(value, most) : undefined;
// The project's version grammar: three numbers and an optional pre-release, no build metadata, at most 64 characters. Copied from
// `readableVersion` of `src/protocol/profile.ts`, which the bot checks before it writes a version: nothing a page shows is read
// from a bot's answer without it, so a direction mark or a line break never reaches a line.
const VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/;
const MOST_VERSION = 64;
const version = (value: unknown): string | undefined =>
  typeof value === "string" && value.length <= MOST_VERSION && VERSION.test(value)
    ? value
    : undefined;

function phaseOf(value: unknown): UpdatesPhase | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "idle") return { kind: "idle" };
  const at = version(value.version);
  if (at === undefined) return undefined;
  if (value.kind === "installing") return { kind: "installing", version: at };
  if (value.kind === "restarting") {
    const note = value.note === null ? null : sentence(value.note, MOST_SENTENCE);
    return note === undefined ? undefined : { kind: "restarting", version: at, note };
  }
  const text = value.kind === "failed" ? sentence(value.text, MOST_SENTENCE) : undefined;
  return text === undefined ? undefined : { kind: "failed", version: at, text };
}

const UNREAD: Declared = { version: "", kind: "unknown" };

/**
 * The declaration of the newer version. One that does not read is `unknown`, not a refusal of the answer: it only means the update cannot be
 * checked. A part the app has no name for is left out, so a later release may name another.
 */
function declarationOf(value: unknown): Declared {
  if (!isRecord(value)) return UNREAD;
  const at = version(value.version);
  if (at === undefined) return UNREAD;
  if (value.kind === "none" || value.kind === "unknown") return { version: at, kind: value.kind };
  if (value.kind !== "declared" || !isRecord(value.requires)) return UNREAD;
  const requires: { [part in PartName]?: { [other in PartName]?: string } } = {};
  for (const part of PART_NAMES) {
    const minimums = value.requires[part];
    if (minimums === undefined) continue;
    if (!isRecord(minimums)) return UNREAD;
    const read: { [other in PartName]?: string } = {};
    for (const other of PART_NAMES) {
      const minimum = minimums[other];
      if (minimum === undefined) continue;
      const at = version(minimum);
      if (at === undefined) return UNREAD;
      read[other] = at;
    }
    requires[part] = read;
  }
  return { version: at, kind: "declared", requires };
}

function relaysOf(value: unknown): UpdatesState["relays"] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((entry) => {
      if (!isRecord(entry)) return [];
      // An older bot's `stale` is not read: a relay is updated by hand, and the app does not say whether it restarted.
      const [at, name] = [version(entry.version), sentence(entry.name, 256)];
      return at === undefined || !name ? [] : [{ name, version: at }];
    })
    .slice(0, MOST_RELAYS);
}

function rowOf(value: unknown): WorkRow[] {
  if (!isRecord(value)) return [];
  const channel = readHex(value.channel, 32);
  const [thread, title] = [sentence(value.thread, 200), sentence(value.title, MOST_CLAUSE)];
  const [hold, call] = [sentence(value.hold, MOST_CLAUSE), sentence(value.call, MOST_CLAUSE)];
  if (channel === undefined || !thread || title === undefined || !hold) return [];
  return [{ channel, thread, title, hold, ...(call !== undefined && { call }) }];
}

/** The running work, or none: a row that does not read is left out, and it never refuses the state. */
function workOf(value: unknown): Work | undefined {
  if (!isRecord(value) || !Array.isArray(value.rows)) return undefined;
  const rows = value.rows.flatMap(rowOf);
  if (rows.length === 0) return undefined;
  const { unsent } = value;
  return {
    rows: rows.slice(0, MOST_ROWS),
    ...(rows.length > MOST_ROWS && { more: rows.length - MOST_ROWS }),
    ...(typeof unsent === "number" && Number.isSafeInteger(unsent) && unsent > 0 && { unsent }),
  };
}

function blockedOf(value: unknown): UpdatesState["blocked"] | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !BLOCKED_KINDS.includes(value.kind)) return undefined;
  const text = sentence(value.text, MOST_SENTENCE);
  return text === undefined ? undefined : { kind: value.kind as BlockedKind, text };
}

function stateOf(value: unknown): UpdatesState | undefined {
  if (!isRecord(value)) return undefined;
  const installed = version(value.installed);
  const newer = value.newer === null ? null : version(value.newer);
  const { checkedAt } = value;
  const checkFailure =
    value.checkFailure === null ? null : sentence(value.checkFailure, MOST_CLAUSE);
  const phase = phaseOf(value.phase);
  const blocked = blockedOf(value.blocked);
  // A release has none; a dev pack's commit is 7 to 40 lowercase hex digits (`readableBuild` of the protocol).
  const build = value.build ?? null;
  if (
    installed === undefined ||
    newer === undefined ||
    (checkedAt !== null && !Number.isFinite(checkedAt)) ||
    checkFailure === undefined ||
    phase === undefined ||
    blocked === undefined ||
    (build !== null && !(typeof build === "string" && /^[0-9a-f]{7,40}$/.test(build)))
  )
    return undefined;
  const work = workOf(value.work);
  return {
    installed,
    newer,
    checkedAt: checkedAt as number | null,
    checkFailure,
    phase,
    blocked,
    build,
    relays: relaysOf(value.relays),
    ...(value.declaration !== undefined && { declaration: declarationOf(value.declaration) }),
    ...(work !== undefined && { work }),
  };
}

const json = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
};

/** The bot's `updates.json`, or none when it does not read. */
export const readUpdates = (bytes: Uint8Array): UpdatesState | undefined => stateOf(json(bytes));

/** The bot's `update.json`: its state and the outcome of the ask. */
export function readUpdate(bytes: Uint8Array): UpdateState | undefined {
  const value = json(bytes);
  const state = stateOf(value);
  const raw = isRecord(value) ? value.outcome : undefined;
  if (!state || !isRecord(raw)) return undefined;
  if (raw.kind === "started" || raw.kind === "stale")
    return { ...state, outcome: { kind: raw.kind } };
  const [why, text] = [sentence(raw.why, 64), sentence(raw.text, MOST_SENTENCE)];
  if (raw.kind !== "refused" || !why || text === undefined) return undefined;
  return { ...state, outcome: { kind: "refused", why, text } };
}
