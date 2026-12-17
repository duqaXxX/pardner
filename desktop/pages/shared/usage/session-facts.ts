/**
 * The session's data line as the thread's head draws it. The bot writes one line
 * (`⚡ bypass · Sonnet · effort low · main (+0,-0) · ctx 7% · 457.4k tokens · demo`), read here by its parts, in the order it wrote them,
 * so that the row draws the model, the branch, the context and the tokens each in its own way; a part it does not know is `plain`.
 */
import { shown, shownInProse } from "../markdown/marks.ts";
import { type ThreadSettings, threadSwitches } from "../reading/session-settings.ts";
import { type SessionUsage, usageLine } from "../reading/session-text.ts";

export type Fact =
  | { readonly is: "plain" | "model" | "tokens" | "advisor"; readonly text: string }
  | {
      readonly is: "branch";
      readonly name: string;
      readonly added: number;
      readonly removed: number;
    }
  | { readonly is: "context"; readonly percent: number };

export interface SessionFacts {
  readonly parts: readonly Fact[];
  /** The whole line marked as the row draws it, each part as its own (the branch as code): the row's tooltip. */
  readonly text: string;
  /** Where the right side of the row starts: the context or the tokens, with what the bot wrote after them. */
  readonly firstRight: number | undefined;
}

const SEPARATOR = " · ";

/** A whole number (a sign, ASCII digits), none for one the page cannot hold. */
function integer(text: string): number | undefined {
  if (!/^[+-]?\d+$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

const BLANK = /^[\t\p{Zs}]$/u;

/** `text` without the spaces and tabs at its ends. By index: a pattern anchored at the end costs a long run of spaces once for each. */
function trimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && BLANK.test(text.charAt(start))) start++;
  while (end > start && BLANK.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

/** `main (+12,-3)`, or `(+12,-3)` with no branch: the name, the counts, and the part as written before the `(+` and from it. */
function changes(part: string) {
  const open = part.lastIndexOf("(+");
  if (!part.endsWith(")") || open < 0) return undefined;
  const counts = part.slice(open + 2, -1).split(",-");
  const [added, removed] = counts.map(integer);
  if (counts.length !== 2 || added === undefined || removed === undefined) return undefined;
  const lead = part.slice(0, open);
  return { name: trimmed(lead), added, removed, lead, tail: part.slice(open) };
}

// The mode mark and the effort, which the turn-end message writes around the model.
const ASIDES = ["⚡ ", "⏸ ", "effort "];
const MARKS = ["⚡ ", "⏸ "];
const ADVISOR = "advisor ";

/** The mark of what `settings` report: the two switches, and for Normal the name of the mode in force when the bot says one (#328). */
function modeMark(settings: ThreadSettings): string | undefined {
  const { plan, bypass } = threadSwitches(settings);
  if (plan) return bypass ? "⏸ plan, then ⚡ bypass" : "⏸ plan";
  if (bypass) return "⚡ bypass";
  return settings.runs === undefined ? undefined : shownInProse(`Normal (${settings.runs})`);
}

/**
 * `line` by its parts, and the thread's `advisor` as a fact of its own. Each is marked as it is drawn (#298): the branch, which is monospace,
 * as code, the others as prose. The first part that is no mode mark or effort is the model: the turn-end message writes it right after the mark. The
 * advisor comes from the thread's `settings`, whichever message carries them, and is drawn after the model, where the turn-end message wrote it: an
 * `advisor` part of the line itself is dropped, so that it shows once, and none for a thread whose settings name none. The mode mark comes
 * from the `settings` instead while those are `current`, not older than the line: a plan mode can end with no turn-end message to
 * write a new line, and a session that cannot name its model writes a new line with no settings. The mode in force of a Normal thread is in no
 * line, and its bot writes settings only when they change: it is drawn from older settings too, under a line with no mark of its own.
 */
export function sessionFacts(
  line: string | undefined,
  advisor?: string,
  settings?: ThreadSettings,
  current = false,
): SessionFacts {
  const parts: Fact[] = [];
  const written: string[] = [];
  const marking = current ? settings : undefined;
  const split = line === undefined ? [] : line.split(SEPARATOR);
  const unmarked =
    settings?.choice.mode === "normal" &&
    !split.some((part) => MARKS.some((m) => part.startsWith(m)));
  const drawn = marking ?? (unmarked ? settings : undefined);
  const mark = drawn && modeMark(drawn);
  if (mark) {
    parts.push({ is: "plain", text: mark });
    written.push(mark);
  }
  let named = false;
  for (const part of split) {
    if (part.startsWith(ADVISOR)) continue;
    if (marking !== undefined && MARKS.some((m) => part.startsWith(m))) continue;
    const found = changes(part);
    if (found) {
      const { added, removed } = found;
      parts.push({ is: "branch", name: shown(found.name), added, removed });
      written.push(shown(found.lead) + found.tail);
      continue;
    }
    const percent =
      part.startsWith("ctx ") && part.endsWith("%") ? integer(part.slice(4, -1)) : undefined;
    if (percent !== undefined) {
      parts.push({ is: "context", percent });
      written.push(part);
      continue;
    }
    const text = shownInProse(part);
    if (part.endsWith(" tokens")) parts.push({ is: "tokens", text });
    else if (!named && !ASIDES.some((aside) => part.startsWith(aside))) {
      named = true;
      parts.push({ is: "model", text });
    } else parts.push({ is: "plain", text });
    written.push(text);
  }
  if (advisor !== undefined) {
    const text = shownInProse(`${ADVISOR}${advisor}`);
    const model = parts.findIndex((part) => part.is === "model");
    const marks = written.findIndex(
      (part) => part !== mark && !MARKS.some((m) => part.startsWith(m)),
    );
    const at = model >= 0 ? model + 1 : marks < 0 ? written.length : marks;
    parts.splice(at, 0, { is: "advisor", text });
    written.splice(at, 0, text);
  }
  const right = parts.findIndex((part) => part.is === "context" || part.is === "tokens");
  return { parts, text: written.join(SEPARATOR), firstRight: right < 0 ? undefined : right };
}

/** The context or the tokens as the bot writes them: after the last of the two, its line has only the folder left. */
const MEASURED = /^(?:ctx \d+%|\d+(?:\.\d+)?[kM]? tokens)$/;

/**
 * The bot's line without the folder it ends with, which the channel's header names: what follows the context or the tokens or, with
 * neither, what follows the git part. A line with none of those is kept whole, for its last part may be the model or the branch.
 */
function withoutFolder(session: string): string {
  const parts = session.split(SEPARATOR);
  let last = parts.findLastIndex((part) => MEASURED.test(part));
  if (last < 0)
    last = parts.findLastIndex((part) => part === "git not trusted" || changes(part) !== undefined);
  return last < 0 ? session : parts.slice(0, last + 1).join(SEPARATOR);
}

/**
 * The line the head reads: the thread's session line without its folder, with the session's cost appended when the bot's account has no
 * plan (its profile read); none when there is neither.
 */
export function sessionLine(
  session: string | undefined,
  cost: SessionUsage | undefined,
  profile: { readonly plan?: string | undefined } | undefined,
): string | undefined {
  const spent =
    cost && profile && profile.plan === undefined
      ? // The cost line has no window, so no reset to count down: no time is read.
        usageLine({ profileRead: true, cost, apiSeen: true, place: "composer", now: 0 })
      : undefined;
  return [session && withoutFolder(session), spent].filter(Boolean).join(SEPARATOR) || undefined;
}
