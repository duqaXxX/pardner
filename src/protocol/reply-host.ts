/**
 * The field `host` of a bot's reply to the code view (code host design 4.4): the words of the repository's code host and what it
 * offers. A reply with no such field is one of a bot from before it, and a key a reader does not know is skipped; the vectors are
 * reply-host.json.
 */

import { isRecord } from "./bytes.ts";
import { fail, ok, type Result } from "./result.ts";

/** A code host in its words: its name, what it calls a change request and writes before a number, and whether it has issues. */
export interface ReplyHost {
  readonly name: string;
  readonly change: string;
  readonly sign: string;
  readonly issues: boolean;
}

/** The `host` of a reply as read: `null` for a repository no module knows, `undefined` where the reply has none. */
export function readReplyHost(value: unknown): Result<ReplyHost | null | undefined> {
  if (value === undefined || value === null) return ok(value);
  if (!isRecord(value)) return fail("bad-input");
  const { name, change, sign, issues } = value;
  if (typeof name !== "string" || typeof change !== "string" || typeof sign !== "string")
    return fail("bad-input");
  if (typeof issues !== "boolean") return fail("bad-input");
  return ok({ name, change, sign, issues });
}
