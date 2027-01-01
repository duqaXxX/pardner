/**
 * The readers of the parts of a line that hold a rule of their own, for the app's pages and the table (`table.ts`). The
 * app's reading model loads it (`test/desktop/reading/sources.test.ts` lists what it may), so they stay pure functions
 * of their argument: no state, no console, no storage.
 */

import { isRecord, jsonNumber } from "./bytes.ts";

/** A hook of the owner's that failed on a call, as the bot writes it (`HookFailure`): the row's title and last line, and all it said. */
export interface HookFailure {
  readonly title: string;
  readonly line: string;
  readonly text: string;
  readonly count: number;
}

/** The most rows a line draws: five distinct failures and the row that counts the rest. */
const HOOK_ROWS = 6;

/** What a step's row shows when it is opened (#608): what the call was given and what it said. */
export interface LineDetail {
  readonly input?: string;
  readonly output?: string;
  /** The input is words to read, drawn as Markdown. */
  readonly prose?: true;
}

/** The count of a line's calls, whole; `undefined` for what is no number. */
export const readCalls = (value: unknown): number | undefined => {
  const count = jsonNumber(value);
  return count === undefined ? undefined : Math.trunc(count);
};

/** The failures of a line: the well-formed ones, at most `HOOK_ROWS`; `undefined` when no one is. */
export function readFailures(value: unknown): HookFailure[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const failures: HookFailure[] = [];
  for (const each of value) {
    if (!isRecord(each) || failures.length === HOOK_ROWS) continue;
    const { title, line, text, count } = each;
    if (typeof title === "string" && typeof line === "string" && typeof text === "string")
      if (typeof count === "number" && Number.isInteger(count) && count > 0)
        failures.push({ title, line, text, count });
  }
  return failures.length > 0 ? failures : undefined;
}

// A string of line ends alone draws nothing.
const words = (value: unknown) =>
  typeof value === "string" && /[^\r\n]/.test(value) ? value : undefined;

/** A line's detail, the well-formed parts of it; `undefined` when it holds no text to show. */
export function readDetail(value: unknown): LineDetail | undefined {
  if (!isRecord(value)) return undefined;
  const input = words(value.input);
  const output = words(value.output);
  if (input === undefined && output === undefined) return undefined;
  return {
    ...(input !== undefined && { input }),
    ...(output !== undefined && { output }),
    ...(value.prose === true && { prose: true as const }),
  };
}
