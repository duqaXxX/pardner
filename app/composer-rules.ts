/**
 * The rules of a composer's message that the main process and the pages share (P7 plan 5.5): the limits of the files and the words
 * of each refusal, the names of a message's files, the lines a panel's ticked items
 * add to it, the contract's own check of an assembled message, and the two joins of a draft with a message that comes back to it. Pure
 * data and functions: no DOM, no Electron, no Node, only the contract's shapes.
 */

import { SEAL_OVERHEAD } from "../src/protocol/files.ts";
import { PY_SPACE, prefix } from "../src/text.ts";
import {
  type ArgOf,
  type DraftState,
  MAX_FILE,
  MAX_FILES,
  type PlaceRef,
  REQUESTS,
  type TickedItem,
  type TickedSource,
} from "./host-interface.ts";
import { showHidden } from "./pages/shared/markdown/marks.ts";
import { capital, cutSha, LINE_END } from "./pages/shared/text.ts";

const MIB = 1024 * 1024;

/** The limits of a message's files: the bot judges the same ones again. */
export const LIMITS = {
  pictures: 10,
  picturesBytes: 15 * MIB,
  pictureBytes: 7_500_000,
  pictureSide: 8000,
  file: MAX_FILE + SEAL_OVERHEAD,
  message: 256 * MIB,
} as const;

export const TOO_LONG = "This message is too long to send.";
/** Why a message cannot go now: a place holds one message at a time, the one its set-up will send. */
export const HELD_FIRST =
  "Another message is waiting for a set-up. Send this one when the set-up is done.";
const TOO_MANY_PICTURES = "A message can hold 10 images at most.";
const PICTURES_TOO_BIG = "The images of a message can add up to 15 MiB at most.";
export const FILES_TOO_BIG = "The files of a message can add up to 256 MiB at most.";
export const TOO_MANY_FILES = `A message can hold ${MAX_FILES} files at most.`;

/** The contract's own bound of a file's name (`text(255, 1)`), in the units of its check. */
const MAX_NAME = 255;

/** The type of a file whose own is empty. */
export const UNTYPED = "application/octet-stream";

/**
 * What names a place: a list, not a joined string, since a thread's key is a page's text, which may hold any separator. The store of
 * drafts and the windows each keep a table by it, so that a window and a draft are of one place.
 */
export const placeKey = ({ channel, thread, panel, bot }: PlaceRef): string =>
  JSON.stringify([channel, thread ?? null, panel === true, bot ?? null]);

/** Whether a message that opens a thread is asked of `place` this way: a channel's place opens one by itself, a thread's only as `newThread`. */
export const opensFrom = (place: PlaceRef, newThread: boolean): boolean =>
  (place.thread !== undefined) === newThread;

// What the bot reads as a word or a shell command (`parseCommand` of `src/core/commands.ts`): after the blanks it strips (`PY_SPACE`), `!`
// with or without a command after it, or `/` followed by a character that is no such blank. `/` alone and `/ text` are prompts, and
// `` `/model x` `` is none.
const COMMAND = new RegExp(`^[${PY_SPACE}]*(?:!|/[^${PY_SPACE}])`);

/** Whether the bot reads `text` as a word or a shell command: the one definition the page and the main process share. */
export const isCommand = (text: string): boolean => COMMAND.test(text);

/**
 * Whether the message window is asked for a labelled message of a channel's composer: for any message with files (the bot reads it
 * literally, never as a word, `literal` of `src/chat/relay/inbound.ts`) and for a text that is no word and no shell command.
 * The composer asks it of the message it would send, and the main process again of the draft when the window's Send comes.
 */
export const startsThread = (text: string, files: boolean): boolean => files || !isCommand(text);

// The words the bot answers itself, with no turn of the agent: its own (`WORD` of `src/core/commands.ts`, and `bypass`, the alias the
// app's buttons send) and the settings words. Some are its own only with nothing after them: followed by text they go to the agent.
const WORDS = (
  "help guide bind unbind bypass-permissions bypass plan status stop memory skills terminal fork diff rewind next resume open tag untag " +
  "pin unpin pardner model effort advisor"
).split(" ");
const BARE_ONLY: ReadonlySet<string> = new Set(
  "guide status stop memory skills terminal".split(" "),
);
// The agent's commands that report on the session or compact it (`cost` and `stats` are its other names for `usage`): the owner asked
// for no work of it, so their end is no news.
const UPKEEP = "context usage cost stats compact".split(" ");
const NO_WORK: ReadonlySet<string> = new Set([...WORDS, ...UPKEEP]);
const WORD_AND_REST = new RegExp(`^[${PY_SPACE}]*/([^${PY_SPACE}]+)[${PY_SPACE}]*([\\s\\S]*)$`);

/** Whether `text` is one of `words`, typed as the bot reads a word; some words are one only with nothing after them. */
function isWordOf(words: ReadonlySet<string>, text: string): boolean {
  const [, word, rest] = WORD_AND_REST.exec(text) || [];
  if (word === undefined) return false;
  const name = word.toLowerCase();
  return words.has(name) && (rest === "" || !BARE_ONLY.has(name));
}

/**
 * Whether a thread's prompt ends no work worth a notification: a word the bot answers itself, or one of the agent's upkeep commands. Any
 * other command of the agent's own (a skill) does, and so does a `!command`, whose output the agent answers. With files the bot reads
 * any text literally.
 */
export function endsNoWork(text: string, files: boolean): boolean {
  return !files && isWordOf(NO_WORK, text);
}

const OWN: ReadonlySet<string> = new Set(WORDS);
const BARE_SHELL = new RegExp(`^[${PY_SPACE}]*![${PY_SPACE}]*$`);

/**
 * Whether a labelled message of a channel opens a thread the window shows by itself: any message with files, and any text that is no
 * word the bot answers itself. The agent's own commands and a `!command` open one; `startsThread` is the message window's question.
 */
export const opensThread = (text: string, files: boolean): boolean =>
  files || (!isWordOf(OWN, text) && !BARE_SHELL.test(text));

/** A file of a draft as the rules see it: its bytes stay in the main process. */
export interface Piece {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** The types that go as pictures; any other file goes as it is. */
const PICTURE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/**
 * Whether a held file is an image of the message: one of the four types a bot reads as an image. It is a tile of the row, counts against
 * the image limits and is listed in `images`. `isPictureType` (attachments/kinds.ts) is the other predicate, of what a pick or a paste
 * reads as a picture (any `image/*`, a TIFF or a HEIC too, which the page may only send as a file).
 */
export const isPicture = (piece: Pick<Piece, "type">) => PICTURE_TYPES.has(piece.type);
// Each file is judged sealed: its bytes and the seal's tag.
const sealed = (piece: Piece) => piece.size + SEAL_OVERHEAD;
const total = (pieces: readonly Piece[], size: (piece: Piece) => number) =>
  pieces.reduce((sum, piece) => sum + size(piece), 0);

/** The notice for a file over the limit of one file. */
export const tooLarge = (name: string) => `“${name}” is over 100 MiB, the most one file can be.`;

/** Why `adding` may not join `held` (a message's files, a picture counted on its bytes and a file sealed), in the words of the notice; nothing when it may. */
export function refusal(adding: Piece, held: readonly Piece[]): string | undefined {
  if (sealed(adding) > LIMITS.file) return tooLarge(adding.name);
  if (held.length >= MAX_FILES) return TOO_MANY_FILES;
  if (isPicture(adding)) {
    const pictures = held.filter(isPicture);
    if (pictures.length >= LIMITS.pictures) return TOO_MANY_PICTURES;
    if (total(pictures, (p) => p.size) + adding.size > LIMITS.picturesBytes)
      return PICTURES_TOO_BIG;
  }
  if (total(held, sealed) + sealed(adding) > LIMITS.message) return FILES_TOO_BIG;
  return undefined;
}

/** Whether an image is kept as it is: within the bytes and the side a bot reads. Anything else is written again as a JPEG. */
export const fitsAsPicture = (bytes: number, side: number) =>
  bytes <= LIMITS.pictureBytes && side <= LIMITS.pictureSide;

/**
 * `names` with each one that an earlier one already has given another, ` 2`, ` 3` before its extension, skipping any name the others
 * hold or were given: `a.png`, `a.png`, `a 2.png` come out as `a.png`, `a 3.png`, `a 2.png`. A message's files are told apart by name
 * before any byte is fetched. A name that takes a number keeps within the contract's 255 units: the base gives up characters, never the
 * extension, and never half of a surrogate pair.
 */
export function uniqueNames(names: readonly string[]): string[] {
  const given = new Set<string>();
  return names.map((name, index) => {
    let unique = name;
    if (given.has(name)) {
      const later = new Set(names.slice(index + 1));
      // A dot at the start or at the end makes no extension, as the system's path rules read a name.
      const dot = name.lastIndexOf(".");
      const [base, kind] =
        dot > 0 && dot < name.length - 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      for (let n = 2; ; n += 1) {
        const room = MAX_NAME - ` ${n}${kind}`.length;
        unique = `${prefix(base, room)} ${n}${kind}`;
        if (!given.has(unique) && !later.has(unique)) break;
      }
    }
    given.add(unique);
    return unique;
  });
}

/** The message `channels:send` takes. */
export type Outgoing = ArgOf<"channels:send">["message"];

/** Whether `message` is the contract's own `outgoing`: the check a message made by the main process needs, which the router gives only a page's call. */
export const isSendable = (message: unknown): message is Outgoing =>
  REQUESTS["channels:send"].arg.is({ message });

/** What the store tells a page of a message it sent (P7 plan 5.5): the call in flight, or the one that failed or was refused, with the words it keeps for its row. */
export interface Entry {
  readonly id: string;
  readonly text: string;
  /** The bot a prompt goes to; none for a text. */
  readonly label?: string;
  readonly phase: "calling" | "queued" | "failed" | "refused";
  /** Why a call that queued nothing did not. */
  readonly line?: string;
  /** The outbox item's name, once the call has answered. */
  readonly name?: string;
  /** A word of the daemon's (`/stop`, a session word): its row is drawn only when it failed. */
  readonly control?: boolean;
  /** A thread's composer sent it to a new thread: it is the channel's message, and its own composer draws it only if it failed. */
  readonly elsewhere?: boolean;
  readonly files?: readonly { name: string; type: string }[];
  /** When it was sent, by this Mac's clock, for its row. It is kept in memory alone and is on no wire. */
  readonly at?: number;
}

/** A draft as a failure or a put back changes it: the field's text, the bot label and the files. */
interface Held<F> {
  readonly text: string;
  readonly label?: string;
  readonly files: readonly F[];
}

/** Whether `text` is empty or only blanks: a message of that text alone is no message. */
export const blank = (text: string) => /^\p{White_Space}*$/u.test(text);

/** What tells a ticked item from another: all it says. */
const itemKey = (item: TickedItem): string => {
  if (item.is === "path") return JSON.stringify([item.is, item.path]);
  if (item.is === "commit") return JSON.stringify([item.is, item.sha, item.subject, item.in]);
  return JSON.stringify([item.is, item.number, item.title, item.url, item.sign, item.change]);
};
/** Whether two ticked items are one: the same kind, saying the same. */
export const sameItem = (one: TickedItem, other: TickedItem): boolean =>
  itemKey(one) === itemKey(other);

/**
 * Whether the items a draft holds of `held` are of the list on `now`: a panel place's draft holds one list's, of its bot and folder (the
 * repository for the repository view), and a thread's reply holds the lists of one bot together. A tick on another source takes their
 * place.
 */
export const sharesSource = (panel: boolean, held: TickedSource, now: TickedSource): boolean =>
  held.bot === now.bot && (!panel || held.folder === now.folder);

/** Whether the row of `item` on the list of `source` is ticked by what a draft holds: never by an item of another source. */
export const rowTicked = (
  panel: boolean,
  refs: DraftState["refs"],
  source: TickedSource,
  item: TickedItem,
): boolean =>
  refs !== undefined &&
  sharesSource(panel, refs.source, source) &&
  refs.items.some((one) => sameItem(one, item));

/** Whether a new thread's draft ticks a pull request or an issue of the list of `source`: the rows the `Repositories` page draws. */
export const ticksListed = (refs: DraftState["refs"], source: TickedSource): boolean =>
  refs !== undefined &&
  sharesSource(true, refs.source, source) &&
  refs.items.some((one) => one.is === "pull" || one.is === "issue");

/** What stands before the number of a pull request or of an issue: the code host's sign for a change request (`!` on some), `#` for an issue. */
export const numberMark = (is: "pull" | "issue", sign = "#"): string =>
  is === "pull" ? sign : "#";

/**
 * What a chip names: the file's own name, `PR #18`, `Issue #4`, or the commit's short sha. The change request of a host that is not
 * GitHub is its sign and number alone, `!18`, since no host gives a short word.
 */
export function referenceName(item: TickedItem): string {
  switch (item.is) {
    case "path":
      return item.path.split("/").filter(Boolean).at(-1) ?? item.path;
    case "pull": {
      const number = `${numberMark(item.is, item.sign)}${item.number}`;
      return item.change === undefined ? `PR ${number}` : number;
    }
    case "issue":
      return `Issue #${item.number}`;
    case "commit":
      return cutSha(item.sha);
  }
}

/** `text` on one line: each run of line terminators becomes a space, so that nothing in an item adds a line to the message. */
const flat = (text: string) => text.split(LINE_END).filter(Boolean).join(" ");

// Claude Code turns `@path` and `@server:resource` in a prompt into the file's content or the resource, before the model reads it. Its
// docs (code.claude.com/docs/en/common-workflows, "Reference files and directories", read 2026-12-21) name the syntax and not where an `@`
// starts one. Measured on 2.1.353, one haiku turn with no tools in a scratch folder, twelve spellings of a file name: only an `@` after
// a blank was expanded; one after `(`, `,`, `"`, a backtick or another `@`, a full width `＠` and `\@` were not. So each `@` that no
// letter, digit or `_` precedes gets a backslash, which reads as the markdown escape it is, and one inside a word (`a@b`) stays.
const MENTION = /(?<![\p{L}\p{N}_\\])@/gu;

/**
 * A line of the items' lines as it reaches the agent: one line, no `@` that starts a mention and every hidden code point written as its
 * number, so that the owner who sees the line sees what a stranger wrote. A U+FFFC is left out: it is no text, and the field drops it too.
 */
const safe = (line: string): string =>
  showHidden(flat(line).replaceAll("\uFFFC", "").replace(MENTION, "\\@"));

/** A title or a subject after `head`, as one line whatever gh gave. */
function titled(head: string, title: string): string {
  const one = flat(title).trim();
  return one === "" ? head : `${head} ${one}`;
}

/** The line a pull request, an issue or a commit adds; a file joins the `Files:` line instead. */
function itemLine(item: Exclude<TickedItem, { is: "path" }>): string {
  if (item.is === "commit") {
    const head = `Commit ${cutSha(item.sha)}`;
    if (item.in === undefined) return titled(head, item.subject);
    // The session runs in the bound folder: the line says which subfolder's commit it is.
    const at = titled(`${head} in`, item.in);
    return titled(flat(item.subject).trim() === "" ? at : `${at}:`, item.subject);
  }
  const head = item.is === "pull" ? capital(item.change ?? "pull request") : "Issue";
  const number = `${numberMark(item.is, item.sign)}${item.number}`;
  return titled(`${head} ${number}`, item.title) + (item.url === "" ? "" : `: ${item.url}`);
}

/**
 * The lines the ticked items add to a message, none for no item: the files on one line, then each pull request, issue and commit on its
 * own, in the order ticked.
 */
export function referenceLines(items: readonly TickedItem[]): string | undefined {
  const paths: string[] = [];
  const others: string[] = [];
  for (const item of items) {
    if (item.is === "path") paths.push(item.path);
    else others.push(itemLine(item));
  }
  const lines = [...(paths.length > 0 ? [`Files: ${paths.join(", ")}`] : []), ...others];
  // A file's name and an address are made safe as a title is.
  return lines.length === 0 ? undefined : lines.map(safe).join("\n");
}

/** The message as it is sent: the text, then the items' lines after a blank line. */
export function composedWith(text: string, items: readonly TickedItem[]): string {
  const lines = referenceLines(items);
  if (lines === undefined) return text;
  return blank(text) ? lines : `${text}\n\n${lines}`;
}

/**
 * A held message given back to the draft: as it was into an empty draft, else in front of it with a blank
 * line between and the files joined. The held label wins.
 */
export function putBack<F>(
  held: Held<F>,
  draft: Omit<Held<F>, "label">,
): Held<F> & { label?: string } {
  const files = [...held.files, ...draft.files];
  const { label } = held;
  if (blank(draft.text)) return { text: held.text, label, files };
  if (blank(held.text)) return { text: draft.text, label, files };
  return { text: `${held.text}\n\n${draft.text}`, label, files };
}

/** A draft of the page: the field's text and the bot label. */
interface Drafted {
  readonly text: string;
  readonly label?: string | undefined;
}

/** The `channels:acknowledge` that closes the refused message `name` of `channel`. */
export const acknowledging = (channel: string, name: string): ArgOf<"channels:acknowledge"> => ({
  channel,
  names: [name],
});

/**
 * `later` with the texts of `earlier` in front of it, as a held message comes back (`putBack`). The mention is `later`'s own,
 * else the newest of `earlier`'s that has one.
 */
export function inFront(
  earlier: readonly Drafted[],
  later: Drafted,
): { text: string; label?: string } {
  const text = earlier.reduceRight(
    (rest, one) => putBack({ text: one.text, files: [] }, { text: rest, files: [] }).text,
    later.text,
  );
  const label = later.label ?? earlier.findLast((one) => one.label !== undefined)?.label;
  return { text, ...(label !== undefined && { label }) };
}

/**
 * A field or a draft in which nothing was chosen: no text, and no label other than `own`, one the app wrote there
 * itself (a panel's, or the one a failed send gave back).
 */
export function untouched(
  field: { readonly text: string; readonly label?: string | undefined },
  own: string | undefined,
): boolean {
  return field.text === "" && (field.label === undefined || field.label === own);
}

/** `label` where the app writes it into the field itself, in a panel's composer: no choice of the owner's. */
export function appLabel(where: { panel: boolean }, label: string | undefined): string | undefined {
  return where.panel ? label : undefined;
}

/**
 * A call that failed gives its text back: into an empty field with no label (the panel's own label being the
 * entry's, no later choice), with the label of a channel's composer. The files are the store's own (`restore` of
 * `main/composer-drafts.ts`). A text typed since, a label chosen since, a command and a reply are never written over; the draft itself is then returned.
 */
export function restoreAfterFailure<D extends Drafted>(
  draft: D,
  entry: Pick<Entry, "text" | "label" | "control">,
  where: { thread: boolean; panel: boolean },
): D {
  if (entry.control || !untouched(draft, appLabel(where, entry.label))) return draft;
  return {
    ...draft,
    text: entry.text,
    label: where.thread ? undefined : entry.label,
  };
}
