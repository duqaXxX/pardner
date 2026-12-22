/**
 * A thread's fields (thread fields design, 4; thread state design, 2): its title, its settings, its session's line and cost, its note
 * and its state, each the content of
 * a message of its own that the header marks. A field message is a kind 11 whose `thread` is the root and whose `re` names its own
 * sender and the field name of that root and slot, a name no message has. Each slot is written whole, so the newest field message of
 * a slot and sender is its value. A key a reader does not know is skipped; a known key that does not read refuses the whole item.
 */

import { bytesEqual, Writer } from "./bytes.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import type { Draft } from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

/** The slots, in the order of the byte their name is hashed with. */
export const FIELD_SLOTS = ["title", "settings", "work", "note", "state"] as const;
export type FieldSlot = (typeof FIELD_SLOTS)[number];

/** Where the owner says a thread's work stands (thread state design 1); a thread with no state written is `active`. */
export const WORK_STATES = ["active", "verify", "publish", "done"] as const;
export type WorkState = (typeof WORK_STATES)[number];

/** What a thread runs with, as a turn-end carries it: `mode` is the one in force, `bypass` the thread's switch (in plan, what follows the approval), `runs` the name of the mode in force. */
export interface FieldSettings {
  model: string;
  effort: string;
  mode: "normal" | "plan" | "bypass";
  bypass: boolean;
  /** The advisor's model; absent for off. */
  advisor?: string | undefined;
  /** Plan stays in a new process of the agent; written only when true. */
  planStays?: true | undefined;
  /** The name of the mode in force, 1 to 64 characters (code points); absent from a bot that does not say it. */
  runs?: string | undefined;
}

/** The value of one slot: the content of its field message, and the slot. */
export type FieldValue =
  | { slot: "title"; title: string }
  | { slot: "settings"; settings: FieldSettings }
  /** The session's line, and the session's cost with the time it was noted; each absent when the turn-end has none. */
  | { slot: "work"; session?: string | undefined; usage?: { at: number; cost: number } | undefined }
  /** 0 to 500 characters; empty for no note. */
  | { slot: "note"; note: string }
  /** Written by an app device alone, always to `STATE_BYTES` bytes. */
  | { slot: "state"; state: WorkState };

const KIND_EDIT = 11;
const MAX_NOTE = 500;
const MAX_COST = 1_000_000_000;
const MAX_RUNS = 64;
/** The length of a state's content, whatever the value: the relay sees a message's size, so the size must say nothing (thread state design 2). */
const STATE_BYTES = 32;
const MODES: readonly unknown[] = ["normal", "plan", "bypass"];

/** The name the field message of `slot` in the thread rooted at `root` names as its `re`: a slot outside the five throws. */
export const fieldName = (platform: Platform, root: Reference, slot: FieldSlot): Bytes =>
  platform
    .sha256(
      new Writer()
        .label("field-name")
        .b32(root.device)
        .b16(root.name)
        .u8(FIELD_SLOTS.indexOf(slot))
        .bytes(),
    )
    .slice(0, 16);

/** The slot of a field message, read from its header alone (design 6), opened or not; `undefined` for any other message. */
export function fieldSlot(
  platform: Platform,
  h: Pick<MessageHeader, "kind" | "sender" | "re" | "thread">,
): FieldSlot | undefined {
  const { kind, sender, re, thread } = h;
  if (kind !== KIND_EDIT || !thread || !re || !bytesEqual(re.device, sender)) return undefined;
  return FIELD_SLOTS.find((slot) => bytesEqual(re.name, fieldName(platform, thread, slot)));
}

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const filled = (v: unknown): v is string => typeof v === "string" && v !== "";
/** A name of the mode in force (`FieldSettings.runs`): 1 to 64 code points. */
export const isRuns = (v: unknown): v is string =>
  // A code point is one or two UTF-16 units: a longer string is refused before it is split.
  filled(v) && v.length <= 2 * MAX_RUNS && [...v].length <= MAX_RUNS;

function readSettings(v: unknown): FieldSettings | undefined {
  if (!record(v)) return undefined;
  const { model, effort, mode, bypass, advisor, planStays, runs } = v;
  if (!filled(model) || !filled(effort) || !MODES.includes(mode) || typeof bypass !== "boolean")
    return undefined;
  if (advisor !== undefined && !filled(advisor)) return undefined;
  if (runs !== undefined && !isRuns(runs)) return undefined;
  return {
    model,
    effort,
    mode: mode as FieldSettings["mode"],
    bypass,
    ...(advisor !== undefined && { advisor }),
    ...(planStays === true && { planStays }), // as the bot reads it: anything but true is no word
    ...(runs !== undefined && { runs }),
  };
}

/** A usage's time and cost, `null` when it does not read. */
function readCost(v: unknown): { at: number; cost: number } | null {
  if (!record(v)) return null;
  const { at, cost } = v;
  if (!Number.isSafeInteger(at) || (at as number) < 0) return null;
  if (typeof cost !== "number" || !(cost >= 0 && cost <= MAX_COST)) return null;
  return { at: at as number, cost };
}

/** The value of `slot` in a field message's content, or `bad-input`. */
export function readField(slot: FieldSlot, content: string): Result<FieldValue> {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return fail("bad-input");
  }
  if (!record(json)) return fail("bad-input");
  switch (slot) {
    case "title":
      return typeof json.title === "string" ? ok({ slot, title: json.title }) : fail("bad-input");
    case "settings": {
      const settings = readSettings(json.settings);
      return settings ? ok({ slot, settings }) : fail("bad-input");
    }
    case "work": {
      const { session } = json;
      const usage = json.usage === undefined ? undefined : readCost(json.usage);
      if ((session !== undefined && typeof session !== "string") || usage === null)
        return fail("bad-input");
      return ok({
        slot,
        ...(session !== undefined && { session }),
        ...(usage !== undefined && { usage }),
      });
    }
    case "note": {
      const { note } = json;
      // A code point is one or two UTF-16 units: a longer string is refused before it is split.
      return typeof note === "string" && note.length <= 2 * MAX_NOTE && [...note].length <= MAX_NOTE
        ? ok({ slot, note })
        : fail("bad-input");
    }
    case "state": {
      const state = WORK_STATES.find((known) => known === json.state);
      return state ? ok({ slot, state }) : fail("bad-input");
    }
    default:
      return fail("bad-input");
  }
}

/** The content of a value: its known keys alone, and a state's padded to its one length. */
function contentOf(v: FieldValue): string {
  switch (v.slot) {
    case "title":
      return JSON.stringify({ title: v.title });
    case "settings": {
      const s = v.settings;
      return JSON.stringify({
        settings: {
          model: s.model,
          effort: s.effort,
          mode: s.mode,
          bypass: s.bypass,
          ...(s.advisor !== undefined && { advisor: s.advisor }),
          ...(s.planStays === true && { planStays: true }),
          ...(s.runs !== undefined && { runs: s.runs }),
        },
      });
    }
    case "work":
      return JSON.stringify({
        ...(v.session !== undefined && { session: v.session }),
        ...(v.usage !== undefined && { usage: { at: v.usage.at, cost: v.usage.cost } }),
      });
    case "note":
      return JSON.stringify({ note: v.note });
    case "state":
      // Spaces after a JSON value are read over; every value is ASCII, so a character is a byte.
      return JSON.stringify({ state: v.state }).padEnd(STATE_BYTES);
  }
}

/**
 * The draft of `sender`'s field message of `value`'s slot in the thread rooted at `root`, for the bot's outbox and the app's: a kind
 * 11 with the root as its `thread` and the sender and the field name as its `re`. `bad-input` for a value `readField` would refuse.
 */
export function fieldDraft(
  platform: Platform,
  sender: Bytes,
  root: Reference,
  value: FieldValue,
): Result<Draft> {
  const content = contentOf(value);
  if (!readField(value.slot, content).ok) return fail("bad-input");
  return ok({
    kind: KIND_EDIT,
    thread: root,
    re: { device: sender, name: fieldName(platform, root, value.slot) },
    content,
  });
}
