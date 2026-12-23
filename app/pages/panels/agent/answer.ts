/**
 * The answer of the `agent` panel (#617), one blob of JSON: the entries of an agent's record from `base` on, what the run is now
 * and `have`, which the next request sends back. Its shape is `test/fixtures/agent-panel/answer.json`. Every text is another
 * device's.
 */
import { isRecord, parseObject } from "../../shared/reading/ids.ts";
import { type LineFields, readLine } from "../../shared/reading/message.ts";
import { utf8 } from "../viewer/content.ts";

export type AgentEntry =
  /** `report` marks a text the agent handed back as its report. */
  | {
      readonly is: "prompt" | "instruction" | "text";
      readonly text: string;
      readonly report?: true;
    }
  /** `line` is a thread line's content. */
  | { readonly is: "call"; readonly id: string; readonly line: LineFields }
  /** An entry this app cannot read: it keeps its place, which `base` counts by. */
  | { readonly is: "unknown" };

/** What the bot says of the run: each is absent where it has no value. */
export interface AgentFacts {
  readonly ended: boolean;
  readonly status?: string;
  readonly calls?: number;
  readonly tokens?: number;
  readonly start?: number;
  readonly end?: number;
  readonly model?: string;
  readonly effort?: string;
  readonly folder?: string;
}

export interface AgentAnswer {
  /** How many entries of the last answers stand before `entries`. */
  readonly base: number;
  readonly have: string;
  readonly facts: AgentFacts;
  readonly entries: readonly AgentEntry[];
}

/** The longest `have` the next request takes (`app/host-interface.ts`). */
const MOST_HAVE = 4096;

const UNKNOWN: AgentEntry = { is: "unknown" };

function readEntry(value: unknown): AgentEntry {
  if (!isRecord(value)) return UNKNOWN;
  const { is, text, id } = value;
  if (is === "prompt" || is === "instruction" || is === "text")
    return typeof text === "string"
      ? { is, text, ...(value.report === true && { report: true }) }
      : UNKNOWN;
  if (is !== "call" || typeof id !== "string") return UNKNOWN;
  const line = readLine(value.line);
  return line ? { is, id, line } : UNKNOWN;
}

const count = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined;

const words = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

function readFacts(value: unknown): AgentFacts | undefined {
  if (!isRecord(value) || typeof value.ended !== "boolean") return undefined;
  const read = {
    status: words(value.status),
    calls: count(value.calls),
    tokens: count(value.tokens),
    start: count(value.start),
    end: count(value.end),
    model: words(value.model),
    effort: words(value.effort),
    folder: words(value.folder),
  };
  const held = Object.fromEntries(Object.entries(read).filter(([, v]) => v !== undefined));
  return { ended: value.ended, ...held };
}

/** The answer `bytes` hold; none for bytes of another shape. */
export function readAgentAnswer(bytes: Uint8Array): AgentAnswer | undefined {
  const answer = parseObject(utf8(bytes));
  if (!answer) return undefined;
  const base = count(answer.base);
  const have = words(answer.have);
  const facts = readFacts(answer.facts);
  const { entries } = answer;
  if (base === undefined || !have || have.length > MOST_HAVE || !facts || !Array.isArray(entries))
    return undefined;
  return { base, have, facts, entries: entries.map(readEntry) };
}
