/**
 * The content of a thread's field message (thread fields design 4), read as `readField` of `src/protocol/fields.ts` reads it: the reading model
 * imports no value of `src/`, and the shared vectors of `thread-field-content.json` hold both readers to one reading. A key it does not know is
 * skipped; a known key that does not read leaves the whole item unread.
 */
import type {
  FieldSettings,
  FieldSlot,
  FieldValue,
  WorkState,
} from "../../../../src/protocol/fields.ts";
import { isRecord } from "./ids.ts";
import { isRuns } from "./session-settings.ts";

/** The five slots, as the link names them. */
export const FIELD_SLOTS: readonly FieldSlot[] = ["title", "settings", "work", "note", "state"];

/** The values of a thread's state, in the order the menu lists them (thread state design 1). */
export const WORK_STATES: readonly WorkState[] = ["active", "verify", "publish", "done"];

const MODES: readonly unknown[] = ["normal", "plan", "bypass"];
const MOST_NOTE = 500;
const MOST_COST = 1_000_000_000;

const filled = (v: unknown): v is string => typeof v === "string" && v !== "";

function readSettings(v: unknown): FieldSettings | undefined {
  if (!isRecord(v)) return undefined;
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
    ...(planStays === true && { planStays }),
    ...(runs !== undefined && { runs }),
  };
}

/** A usage's time and cost, `null` when it does not read. */
function readCost(v: unknown): { at: number; cost: number } | null {
  if (!isRecord(v)) return null;
  const { at, cost } = v;
  if (!Number.isSafeInteger(at) || (at as number) < 0) return null;
  if (typeof cost !== "number" || !(cost >= 0 && cost <= MOST_COST)) return null;
  return { at: at as number, cost };
}

/** The value of `slot` in a field message's content, `undefined` when it does not read. */
export function readFieldContent(slot: FieldSlot, content: string): FieldValue | undefined {
  let json: unknown;
  try {
    // As the codec parses it: a leading byte order mark is no JSON.
    json = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (!isRecord(json)) return undefined;
  switch (slot) {
    case "title":
      return typeof json.title === "string" ? { slot, title: json.title } : undefined;
    case "settings": {
      const settings = readSettings(json.settings);
      return settings && { slot, settings };
    }
    case "work": {
      const { session } = json;
      const usage = json.usage === undefined ? undefined : readCost(json.usage);
      if ((session !== undefined && typeof session !== "string") || usage === null)
        return undefined;
      return {
        slot,
        ...(session !== undefined && { session }),
        ...(usage !== undefined && { usage }),
      };
    }
    case "note": {
      const { note } = json;
      // A code point is one or two UTF-16 units: a longer string is refused before it is split.
      return typeof note === "string" &&
        note.length <= 2 * MOST_NOTE &&
        [...note].length <= MOST_NOTE
        ? { slot, note }
        : undefined;
    }
    case "state": {
      const state = WORK_STATES.find((known) => known === json.state);
      return state && { slot, state };
    }
    default:
      return undefined;
  }
}
