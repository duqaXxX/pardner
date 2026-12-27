/**
 * What a request's row and its notification say of it: the state chip, the tool and its subject, what of the input they do not draw.
 * Pure data and functions: no Node and no browser, since an iPhone extension runs them too. What an agent or a bot wrote comes out
 * marked.
 */
import { relativePath } from "../text.ts";
import { parseObject } from "../values.ts";
import { commandLine, shown, shownLine } from "./marks.ts";
import type { OwnerRequest } from "./owner-request.ts";
import type { ToolSubject } from "./subject.ts";

/** The words of a row's state. `Waiting for you` is a request this device cannot read, which still waits for the owner. */
export type Chip =
  | "Needs approval"
  | "Asked you"
  | "Asks to send"
  | "Asks to take over"
  | "Waiting for you"
  | "Running"
  | "Bot offline"
  | "Queued"
  | "Ended"
  | "Interrupted"
  | "Not run";

/** The detail of a row: `lead` in the line's own font, then `text`, in monospace when `monospaced`. */
export interface Detail {
  readonly lead?: string;
  readonly text: string;
  readonly monospaced: boolean;
  readonly notice?: Notice;
}

/** What of a request its row and its notification do not draw: `fixed` is never cut, `names` (an agent's) is. */
export interface Notice {
  readonly fixed: string;
  readonly names?: string;
}

/** A part of a detail in the order it is read: the dot is the joint between what is left out and the subject. */
type DetailPart =
  | { readonly is: "lead"; readonly text: string }
  | { readonly is: "subject"; readonly text: string; readonly monospaced: boolean }
  | { readonly is: "notice"; readonly notice: Notice }
  | { readonly is: "dot" };

/** A notice in one run of words: its fixed words, then the names of the fields it holds. */
const noticeWords = ({ fixed, names }: Notice): string =>
  names === undefined ? fixed : `${fixed}: ${names}`;

/**
 * The parts of a detail in the order they are read, with their joints, for the row to draw: what is left out stands
 * before a command or a path, which is cut at its end, and after a tool's name that stands alone, which the names of its fields must
 * not push out of sight.
 */
export function detailParts({ lead, text, monospaced, notice }: Detail): DetailPart[] {
  const subject: DetailPart = { is: "subject", text, monospaced };
  const first: DetailPart[] = lead === undefined ? [] : [{ is: "lead", text: lead }];
  if (notice === undefined) return [...first, subject];
  const left: DetailPart = { is: "notice", notice };
  const dot: DetailPart = { is: "dot" };
  return lead === undefined ? [subject, dot, left] : [...first, left, dot, subject];
}

/** The words of a detail in the order they are read, for a screen reader and a notification; the joint is not spoken. */
export function detailWords(detail: Detail): string[] {
  return detailParts(detail)
    .map((part) => {
      if (part.is === "dot") return undefined;
      return part.is === "notice" ? noticeWords(part.notice) : part.text;
    })
    .filter((word): word is string => Boolean(word));
}

const BYPASS_AFTER = "then bypass";

/** What the bot ends a request's title with when approving it turns bypass on; the bot's texts name it `PLAN_THEN_BYPASS`. */
export const THEN_BYPASS = ` · ${BYPASS_AFTER}`;

// `\v`, `\f` and U+0085 are marked as hidden by `shownLine`, so none of them breaks the line.
const BREAK = /\r\n|[\n\r\u2028\u2029]/g;

/** `text` as the row's one line: each line break written as `↵`, so that a second line cannot hide behind the first, then marked and cut. */
export const oneLine = (text: string): string => shownLine(text.replace(BREAK, " \u21b5 "));

/** The chip of a waiting session by what its request asks. */
export function chipOf(owner: OwnerRequest | undefined): Chip {
  switch (owner?.is) {
    case "permission":
    case "shell":
      return "Needs approval";
    case "question":
      return "Asked you";
    case "hold":
      return "Asks to send";
    case "terminal":
      return "Asks to take over";
    default:
      return "Waiting for you";
  }
}

/** The most names a notice holds, and the most characters drawn of each. */
const NAMES = 3;
const NAME_CHARACTERS = 40;
const PLAIN = /^[\x20-\x7e]$/;

// A field's name is an identifier: a line feed is `↵` and every other character beyond printable ASCII its number, so that none
// hides, breaks the line or passes for the dot that joins two parts. Cut as drawn, with no number split.
function fieldName(name: string): string {
  let drawn = "";
  for (const char of name) {
    const code = () => (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    const next = char === "\n" ? "\u21b5" : PLAIN.test(char) ? char : `[U+${code()}]`;
    if (drawn.length + next.length > NAME_CHARACTERS) return `${drawn}\u2026`;
    drawn += next;
  }
  return drawn;
}

type Permission = Extract<OwnerRequest, { is: "permission" }>;

/** What a permission's subject runs or touches, unmarked: its command, else its file written from the bot's bound `folder`. */
export function toolSubject(
  { input, subject }: Permission,
  folder: string | undefined,
): { readonly is: ToolSubject["is"]; readonly text: string } | undefined {
  const value = subject && parseObject(input)?.[subject.key];
  if (!subject || typeof value !== "string") return undefined;
  return { is: subject.is, text: subject.is === "file" ? relativePath(value, folder) : value };
}

/** The fields of a permission that its one line leaves out: all but its subject and those that change nothing of it. */
function leftOut(
  { plan, subject }: Permission,
  fields: Readonly<Record<string, unknown>>,
): string[] {
  // A plan stands in place of the input, which the card does not draw either.
  if (plan !== undefined) return ["plan"];
  // A set: both lists come from the wire, where only the frame bounds them.
  const unsaid = new Set(subject ? [subject.key, ...subject.quiet] : []);
  return Object.keys(fields).filter((key) => !unsaid.has(key));
}

function noticeOf(
  owner: Permission,
  fields: Readonly<Record<string, unknown>>,
  title: string,
): Notice | undefined {
  const names = leftOut(owner, fields);
  const bypass = title.endsWith(THEN_BYPASS) ? BYPASS_AFTER : undefined;
  if (names.length === 0) return bypass === undefined ? undefined : { fixed: bypass };
  const count = `+${names.length} more`;
  const named = names.slice(0, NAMES).map(fieldName);
  if (names.length > NAMES) named.push("\u2026");
  return { fixed: bypass ? `${bypass} \u00b7 ${count}` : count, names: named.join(", ") };
}

/** A permission's tool, what it touches and what of it is not drawn, a command, a question's first text in curly quotes; any other request has none. `title` is the bot's title of the request. */
export function requestDetail(
  owner: OwnerRequest,
  folder: string | undefined,
  title: string,
): Detail | undefined {
  if (owner.is === "permission") {
    const tool = shown(owner.toolName);
    const subject = toolSubject(owner, folder);
    const fields = parseObject(owner.input) ?? {};
    const found = noticeOf(owner, fields, title);
    const notice = found && { notice: found };
    if (subject === undefined) return { text: tool, monospaced: false, ...notice };
    const text = subject.is === "command" ? commandLine(subject.text) : oneLine(subject.text);
    return { lead: tool, text, monospaced: true, ...notice };
  }
  if (owner.is === "shell") return { text: commandLine(owner.command), monospaced: true };
  const first = owner.is === "question" ? owner.questions[0] : undefined;
  return first && { text: `\u201c${shownLine(first.text)}\u201d`, monospaced: false };
}
