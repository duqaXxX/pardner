/**
 * The session's data line as the thread's head draws it. The bot writes one line
 * (`⚡ bypass permissions on · Sonnet · effort low · main (+0,-0) · ctx 7% · 457.4k tokens · demo`), read here by its parts, in the order it wrote them,
 * so that the row draws the model, the branch, the context and the tokens each in its own way; a part it does not know is `plain`.
 */
import { shown, shownInProse } from "../markdown/marks.ts";
import {
  DEFAULT_WORD,
  defaultSwitches,
  type ProfileModel,
  type SessionChoice,
  type Switches,
  type ThreadSettings,
  threadSwitches,
} from "../reading/session-settings.ts";
import { type SessionUsage, usageLine } from "../reading/session-text.ts";

export type Fact =
  | {
      readonly is: "plain" | "mark" | "model" | "tokens" | "advisor" | "effort";
      readonly text: string;
    }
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

/** The mark of `switches`, and for the default mode the name of the mode in force when the bot says one (#328), as the terminal's status bar words it. */
function modeMark({ plan, bypass }: Switches, runs?: string): string | undefined {
  if (plan) return bypass ? "⏸ plan mode on, then ⚡ bypass permissions on" : "⏸ plan mode on";
  if (bypass) return "⚡ bypass permissions on";
  return runs === undefined ? undefined : shownInProse(runs);
}

/**
 * What a choice says in the words and the order of the head: the mode mark, the model, the advisor and the effort. A channel's header and its
 * cards say what new threads start with by it, so that a channel and a thread read the same.
 */
export function choiceFacts(
  choice: SessionChoice,
  models: readonly ProfileModel[] | undefined,
): string[] {
  const named = (value: string) =>
    shownInProse(models?.find((m) => m.value === value)?.name ?? value);
  return [
    modeMark(defaultSwitches(choice)),
    choice.model === DEFAULT_WORD ? "Default" : named(choice.model),
    choice.advisor === undefined ? undefined : `${ADVISOR}${named(choice.advisor)}`,
    `effort ${shownInProse(choice.effort)}`,
  ].filter((fact) => fact !== undefined);
}

/**
 * `line` by its parts, and the thread's `advisor` as a fact of its own. Each is marked as it is drawn (#298): the branch, which is monospace,
 * as code, the others as prose. The first part that is no mode mark, effort or `git` warning is the model: the turn-end message writes it right after the mark. The
 * advisor comes from the thread's `settings`, whichever message carries them, and is drawn after the model, where the turn-end message wrote it: an
 * `advisor` part of the line itself is dropped, so that it shows once, and none for a thread whose settings name none. The mode mark comes
 * from the `settings` instead while those are `current`, not older than the line: a plan mode can end with no turn-end message to
 * write a new line, and a session that cannot name its model writes a new line with no settings. The mode in force of a Default thread is in no
 * line, and its bot writes settings only when they change: it is drawn from older settings too, under a line with no mark of its own.
 * While the settings are `current` they also say the model and the effort, which replace the line's, or come after the mark when the line has
 * none: the model by the name in `models`, and by its value only where the line names none, since a line's name is better than a value. The order
 * is the one `choiceFacts` writes (mark, model, advisor, effort): a channel and a thread read the same.
 */
export function sessionFacts(
  line: string | undefined,
  advisor?: string,
  settings?: ThreadSettings,
  current = false,
  models?: readonly ProfileModel[],
): SessionFacts {
  const parts: Fact[] = [];
  const written: string[] = [];
  const marking = current ? settings : undefined;
  const split = line === undefined ? [] : line.split(SEPARATOR);
  const unmarked =
    settings?.choice.mode === "normal" &&
    !split.some((part) => MARKS.some((m) => part.startsWith(m)));
  const drawn = marking ?? (unmarked ? settings : undefined);
  const mark = drawn && modeMark(threadSwitches(drawn), drawn.runs);
  // What current settings pin of the model and the effort is drawn in place of the line's, which the last turn wrote. A model the bot's list does
  // not hold keeps the line's own name, and is drawn as its value only where the line has none.
  const pinnedValue =
    marking && marking.choice.model !== DEFAULT_WORD ? marking.choice.model : undefined;
  const listed = models?.find((m) => m.value === pinnedValue)?.name;
  const pinned = marking && {
    model: listed === undefined ? undefined : shownInProse(listed),
    fallback: pinnedValue === undefined ? undefined : shownInProse(listed ?? pinnedValue),
    effort:
      marking.choice.effort === DEFAULT_WORD
        ? undefined
        : `effort ${shownInProse(marking.choice.effort)}`,
  };
  let efforted = false;
  if (mark) {
    parts.push({ is: "mark", text: mark });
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
    let text = shownInProse(part);
    if (part.endsWith(" tokens")) parts.push({ is: "tokens", text });
    else if (
      !named &&
      !ASIDES.some((aside) => part.startsWith(aside)) &&
      !part.startsWith("git ")
    ) {
      named = true;
      text = pinned?.model ?? text;
      parts.push({ is: "model", text });
    } else {
      const effort = part.startsWith("effort ");
      if (effort) {
        efforted = true;
        text = pinned?.effort ?? text;
      }
      const marked = MARKS.some((m) => part.startsWith(m));
      parts.push({ is: effort ? "effort" : marked ? "mark" : "plain", text });
    }
    written.push(text);
  }
  // A thread's first turn has written no line yet, and a line may name no model or effort: the settings' own come after the mark.
  const afterMark = mark ? 1 : 0;
  if (pinned?.fallback && !named) {
    parts.splice(afterMark, 0, { is: "model", text: pinned.fallback });
    written.splice(afterMark, 0, pinned.fallback);
  }
  if (pinned?.effort && !efforted) {
    const model = parts.findIndex((part) => part.is === "model");
    const at = model < 0 ? afterMark : model + 1;
    parts.splice(at, 0, { is: "effort", text: pinned.effort });
    written.splice(at, 0, pinned.effort);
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
