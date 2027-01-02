/**
 * A message as the screens read it (app data design, 4.1 and 6): the link's view, with its body read once by the field table's row of its
 * header (messages design, sections 3 and 7). What the body does not say is `unreadable`, never a throw: the text comes from another device
 * and is checked here as data.
 */

import type { Bind, ThreadStep } from "../../../../src/protocol/bot-state.ts";
import { type FieldSlot, type FieldValue, isFieldSlot } from "../../../../src/protocol/fields.ts";
import { readImageList } from "../../../../src/protocol/image-list.ts";
import { isInfo, readItem, rowOf } from "../../../../src/protocol/items.ts";
import {
  type HookFailure,
  type LineDetail,
  readCalls,
  readDetail,
  readFailures,
} from "../../../../src/protocol/line-parts.ts";
import type { Content, RowName } from "../../../../src/protocol/table.ts";
import {
  LINE_KINDS,
  LINE_STATUSES,
  type LineKind,
  type LineStatus,
  RUN_LIMIT,
} from "../../../../src/protocol/words.ts";
import {
  type Hex,
  isRecord,
  jsonNumber,
  parseObject,
  type Ref,
  readBytesId,
  readRef,
  refKey,
} from "./ids.ts";
import { type SessionChoice, type ThreadSettings, threadSettings } from "./session-settings.ts";
import { readSessionUsage, type SessionUsage } from "./session-text.ts";

export type { Bind, HookFailure, LineDetail, LineKind, LineStatus };

const STATUSES: readonly unknown[] = LINE_STATUSES;

/** Whether the call has ended, well or not. */
export const isClosed = (status: LineStatus): boolean =>
  status === "complete" || status === "error";

/** The most lines a row of a body holds (turn work design 2.7). */
export const ROW_LINES = 200;

/** The terminal's own view of a finished call (`Preview` of src/chat/seam.ts), with its body cut in rows for a lazy list. */
export interface LinePreview {
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  /** `diff` for a diff, whose lines the first character tints; empty otherwise. */
  readonly language: string;
  readonly plain: boolean;
  /** The body is the whole of the call: lines of words in one block. */
  readonly record: boolean;
  /** The body in rows of at most `ROW_LINES` lines; a record is one row. */
  readonly rows: readonly string[];
}

/** How the agent's terminal words a finished call when it folds a run of them into one line, `{n}` standing for the count. */
export interface LineFold {
  readonly one: string;
  readonly many: string;
}

/** The sentence for `count` calls. */
export const foldSentence = (fold: LineFold, count: number): string =>
  (count === 1 ? fold.one : fold.many).replaceAll("{n}", String(count));

/** A `TaskUpdate` as the bot writes it into a line's body: without `id`, `name` and `folded`, `startedAt` as wall-clock milliseconds. */
export interface LineFields {
  readonly title: string;
  readonly status: LineStatus;
  readonly details?: string;
  readonly output?: string;
  /** A subagent's or a background command's line. */
  readonly task: boolean;
  /** A card of words to read: its `output` is its body, opened on a click. */
  readonly message: boolean;
  readonly calls: number;
  readonly preview?: LinePreview;
  readonly startedAt?: number;
  /** The task an agent was given, on that agent's line and on its reply. */
  readonly agent?: string;
  /** The type of the agent whose line it is: on every agent's line, and on no other. */
  readonly agentType?: string;
  /** The display name of the model that agent ran on, and the effort its call asked for. */
  readonly model?: string;
  readonly effort?: string;
  /** The hooks that failed on this call, or on a call inside this agent. */
  readonly hookFailures?: readonly HookFailure[];
  /** The file the call named, as the agent wrote it (file-content design, 3.1). */
  readonly path?: string;
  /** The words the line is counted by once it is a finished step of a fold. */
  readonly fold?: LineFold;
  /** What kind of step the line is; none for a tool the bot knows nothing of. */
  readonly kind?: LineKind;
  /** The owner denied the call: it ended in error and is no failure. */
  readonly denied?: true;
  /** A step of the daemon's own (a task's end, a message between agents, a resume): its title is a whole sentence. */
  readonly step?: true;
  /** The line runs or ran in the background. */
  readonly background?: true;
  /** What the row shows when opened. */
  readonly detail?: LineDetail;
  /** The run of the agent whose launch this line is, opaque: what its view asks the bot's `agent` panel about. */
  readonly run?: string;
}

/** `body` cut at line ends into rows of at most `ROW_LINES` lines; none for an empty body. On "\n" alone: the core keeps a hunk's lines as the SDK wrote them. */
export function rowsOf(body: string): string[] {
  if (body === "") return [];
  const lines = body.split("\n");
  const rows: string[] = [];
  for (let from = 0; from < lines.length; from += ROW_LINES)
    rows.push(lines.slice(from, from + ROW_LINES).join("\n"));
  return rows;
}

const str = (value: unknown) => (typeof value === "string" ? value : undefined);

function readPreview(value: unknown): LinePreview | undefined {
  if (!isRecord(value)) return undefined;
  const { title, summary, body } = value;
  if (typeof title !== "string" || typeof summary !== "string" || typeof body !== "string")
    return undefined;
  const record = value.record === true;
  return {
    title,
    summary,
    body,
    language: str(value.language) ?? "",
    plain: value.plain === true,
    record,
    rows: record ? (body === "" ? [] : [body]) : rowsOf(body),
  };
}

/**
 * The fields of a line that `o` holds, each read as a line's: a key it holds with a value that does not read, or `null`, is there
 * with no value, so that a change that empties a field empties it.
 */
function lineParts(o: Record<string, unknown>): Partial<LineFields> {
  const fold =
    Array.isArray(o.fold) && o.fold.length === 2 && o.fold.every((word) => typeof word === "string")
      ? { one: o.fold[0] as string, many: o.fold[1] as string }
      : undefined;
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const yes = (value: unknown) => (value === true ? (true as const) : undefined);
  const readers: { readonly [K in keyof LineFields]-?: (value: unknown) => LineFields[K] } = {
    title: (v) => text(v) as string,
    status: (v) => (STATUSES.includes(v) ? (v as LineStatus) : (undefined as never)),
    details: text,
    output: text,
    task: (v) => v === true,
    message: (v) => v === true,
    calls: (v) => readCalls(v) ?? 0,
    preview: readPreview,
    startedAt: jsonNumber,
    agent: text,
    agentType: text,
    model: text,
    effort: text,
    hookFailures: readFailures,
    path: text,
    fold: () => fold,
    kind: (v) => LINE_KINDS.find((known) => known === v),
    denied: yes,
    step: yes,
    background: yes,
    detail: readDetail,
    run: (v) => (typeof v === "string" && v !== "" && v.length <= RUN_LIMIT ? v : undefined),
  };
  return Object.fromEntries(
    Object.entries(readers).flatMap(([key, read]) =>
      Object.hasOwn(o, key) ? [[key, (read as (value: unknown) => unknown)(o[key])]] : [],
    ),
  );
}

const NO_LINE = { task: false, message: false, calls: 0 };

/** `fields` without the keys that hold no value. */
const held = (fields: Partial<LineFields>): LineFields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as unknown as LineFields;

/** A line's fields as a message's body holds them, which the answer of the `agent` panel holds too; undefined for no line. */
export function readLine(o: unknown): LineFields | undefined {
  if (!isRecord(o) || typeof o.title !== "string" || !STATUSES.includes(o.status)) return undefined;
  return lineOf(o);
}

/** The fields of a line known to hold a title and a status, as a body the field table has read does. */
const lineOf = (o: Record<string, unknown>): LineFields => held({ ...NO_LINE, ...lineParts(o) });

/** The line `fields` as the change `o` leaves it: what the change holds takes the place of what stood, and a title or a status that does not read stands. */
export function changedLine(fields: LineFields, o: Record<string, unknown>): LineFields {
  const { title, status, ...parts } = lineParts(o);
  return held({
    ...fields,
    ...parts,
    ...(title !== undefined && { title }),
    ...(status && { status }),
  });
}

/** A file of an opened body, without the key that opens its blob. */
export interface FileInfo {
  readonly blob: Hex;
  readonly size: number;
  readonly type: string;
  readonly name: string;
}

/** The types that go as images; the thread draws a file of one as a thumbnail, and the composer sends one as an image. */
const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/** Whether the file's type is one that goes as an image. */
export const isImageFile = (file: FileInfo): boolean => IMAGE_TYPES.has(file.type);

/** What a body says, by the row of the field table. Requests and decisions keep their JSON as written: the screen of questions and approvals reads it. */
export type Body =
  /** A text, `say` being how a bot asks it drawn (`notice`, `say`, `tell`), none for a person's. */
  | { readonly is: "text"; readonly markdown: string; readonly say?: string }
  /** A text with a title: a file, which is the message's one blob and whose name it is. */
  | { readonly is: "file"; readonly title: string }
  /** A prompt to a bot. */
  | { readonly is: "prompt"; readonly text: string }
  /** The start of a turn, or of a control: it names the prompt or the control with `re`, and nothing for a turn no prompt opened. */
  | { readonly is: "started" }
  /** The bot did not run the prompt or the control named by `re`; `why` is kept where the app says it: its sender was removed, or only a newer bot reads it. */
  | { readonly is: "not-run"; readonly why?: "removed" | "newer-bot" }
  /** The message that ends the turn named by `re`: every text it wrote, how it ended when not by itself, and whether one was cut. */
  | {
      readonly is: "closing";
      readonly texts: readonly string[];
      readonly ended?: string;
      readonly cut?: true;
    }
  /** The end of a turn that wrote no text. */
  | { readonly is: "ended"; readonly ended?: string }
  /** A piece of the text `at` of the turn named by `re`, as it is written. */
  | { readonly is: "piece"; readonly at: number; readonly markdown: string }
  /** A line of the turn named by `re`, as its first sight. `at`: the texts of the turn before it. */
  | { readonly is: "line"; readonly at: number; readonly fields: LineFields }
  /** The fields that changed of the line named by `re`, which it ends when the header closes. */
  | { readonly is: "line-change"; readonly change: Readonly<Record<string, unknown>> }
  /** The images a call's result held, which are the message's files; `line` is the name of the line they belong to. */
  | { readonly is: "image"; readonly line: Hex }
  /** A scheduled run, at `at` on the bot's clock (epoch milliseconds). The line's words are the app's own. */
  | { readonly is: "run"; readonly at: number }
  /** The sender's own message named by `re`, rewritten as `markdown` or withdrawn. */
  | { readonly is: "change"; readonly withdrawn: boolean; readonly markdown?: string }
  /** A question or an approval for the owner. */
  | {
      readonly is: "request";
      readonly at: number;
      readonly title: string;
      readonly type?: string;
      readonly json: string;
    }
  /** The owner's answer to the request named by `re`. */
  | { readonly is: "decision"; readonly type: string; readonly json: string }
  /** What became of the request named by `re`; `markdown` is the sentence that takes its place. */
  | {
      readonly is: "outcome";
      readonly withdrawn: boolean;
      readonly answered: boolean;
      readonly markdown?: string;
    }
  /** A work's end: with a length or a session's line it stands under the reply, with neither it marks that the whole work ended. */
  | {
      readonly is: "work-done";
      readonly duration?: string;
      readonly durationMs?: number;
      readonly session?: string;
      readonly usage?: SessionUsage;
    }
  /** A control of the app (messages design 9), which no screen draws. */
  | { readonly is: "control"; readonly do?: string; readonly panel?: string }
  /** What a bot answered to the control named by `re`, which no screen draws as a row. */
  | { readonly is: "control-answer"; readonly markdown?: string; readonly unknown?: true }
  /**
   * An item that is nothing in the conversation (a field, a state, a name), or a content that does not read; with
   * `newer` it is of a form only a newer Pardner reads (messages design 11, rules 2 and 4).
   */
  | { readonly is: "other" | "unreadable"; readonly newer?: true };

/** The file a thread's session writes, and since when (the bot's clock). */
export type FileStep = Readonly<Pick<ThreadStep, "path" | "at">>;

/**
 * A channel's setup and defaults as its bot's state message says them (paged-history design 4.8), read by the table's `channel` row:
 * a known field that does not read leaves the whole item unread, `steps` apart, whose entries that do not read are left out.
 */
export interface ChannelState {
  /** The folder and its state; `applied` is no part of a state. */
  readonly bind: Bind;
  readonly defaults: SessionChoice;
  /** The threads the bot works on beyond a prompt's own turn, by their key. */
  readonly working: ReadonlySet<string>;
  /** The threads whose session writes a file now, by their key. */
  readonly steps: ReadonlyMap<string, FileStep>;
  /** The bot removed the channel's folder (`/unbind`): `bind.folder` is the last one it had, and the bot is not set up here until a `/bind`. */
  readonly unbound: boolean;
  /** The bot found a GitHub remote for the folder, or for a repository in a direct subfolder of a folder in none: the GitHub view shows only then. A bot that does not write the field says no. */
  readonly github: boolean;
  /** The folder's repository, or one in a direct subfolder, has no code host: its commits alone show. A bot that does not write the field says no. */
  readonly repository: boolean;
}

function readChannelState(value: Content<"channel">): ChannelState {
  const { folder, state, defaults, working, steps, unbound, github, repository } = value;
  return {
    bind: { folder, state },
    defaults,
    working: new Set(working.map(({ sender, name }) => refKey({ device: sender, name }))),
    steps: new Map(
      steps?.map(({ sender, name, path, at }) => [refKey({ device: sender, name }), { path, at }]),
    ),
    unbound: unbound === true,
    github: github === true,
    repository: repository === true,
  };
}

/** What the link tags a field message with (thread fields design 7), and what its content says. */
export interface MessageField {
  readonly slot: FieldSlot;
  /** The kind of the sender's device the link read from the device logs; absent when it could not tell. */
  readonly senderKind?: "app" | "bot";
  /** Whether this device opened the content: false with no key for its epoch. */
  readonly opened: boolean;
  /** The slot's value, when the content opened and reads as the slot's. */
  readonly value?: FieldValue;
}

export interface Message {
  readonly item: "message";
  readonly position: number;
  readonly channel: Hex;
  readonly sender: Hex;
  readonly name: Hex;
  /** The hex of the sender, then of the name: how a thread is keyed, the thread its opening prompt opened. */
  readonly key: string;
  /** Milliseconds since the epoch. */
  readonly time: number;
  /** The header's type and topic, as the link gave them. */
  readonly type: number;
  readonly topic: number;
  /** The row of the field table the header names; absent for a type, or a topic of a message or an approval, this version does not know. */
  readonly row?: RowName;
  /** The header says it ends the item its `re` names. */
  readonly closes: boolean;
  readonly to?: Hex;
  readonly re?: Ref;
  /** The thread the header names, the key of its opening prompt's reference; absent for one that opens a thread or has none. */
  readonly thread?: string;
  readonly body: Body;
  /** Whether the content opened as a JSON object: false for one this device cannot open, whose header thread is all that is known of its place. */
  readonly opened: boolean;
  readonly files: readonly FileInfo[];
  /** The end of a turn or a control's answer that says no session ran (`"session": false`): a word, or a refusal. */
  readonly noSession: boolean;
  /** A control's answer that says the channel's folder. */
  readonly bind?: Bind;
  /** A channel's state its content reads as; absent for any other message and for a state the codec refuses. */
  readonly channelState?: ChannelState;
  /** What a control's answer says new threads start with. */
  readonly defaults?: SessionChoice;
  /** What a control's answer says the session runs with. */
  readonly settings?: ThreadSettings;
  /** The channel a panel's request says it was asked from (`about.channel`), which its own channel, the Panels one, does not. */
  readonly panelChannel?: string;
  /** A control's answer that names the time the file it carries was last changed, on the bot's clock. */
  readonly modified?: number;
  /** A field message of its thread, opened or not: it holds a value of the thread and is read as no other message is. */
  readonly field?: MessageField;
  /** A step drawn from the copy alone: its changes are on the relay, so it says no state until it is told again. */
  readonly alone?: true;
  /** On a thread's first message: the time of the bot's last change of a step, which the copy does not keep. */
  readonly stepped?: number;
}

/** The reference of a message: its sender and its name. */
export const refOf = (message: Message): Ref => ({ device: message.sender, name: message.name });

/** A text with `say` `notice`: a small line of the daemon's own (`Stopped.`), which the screens draw as a system event when a bot wrote it. */
export const isNotice = (message: Message): boolean =>
  message.body.is === "text" && message.body.say === "notice";

/** An information item and a decision are drawn as no row (messages design 4). */
export const isRowless = (message: Pick<Message, "type" | "row">): boolean =>
  isInfo(message) || message.row === "decision";

/** Whether a thread's hint stands when this message of the session's bot comes after it: a work's end. */
export const leavesHint = (message: Message): boolean => message.body.is === "work-done";

/**
 * `files` with the images the content's `images` names first, in the order of its entries, then the others as they were; `files` as they were when
 * the list is malformed (`readImageList`, the rules the bot reads it by) or an
 * entry's `name` is not the name of exactly one file of the message, of an image type, which no other entry names. A prompt and a text both
 * carry it.
 */
function placed(
  files: readonly FileInfo[],
  fields: Record<string, unknown> | undefined,
): readonly FileInfo[] {
  const entries = readImageList(fields?.images);
  if (!entries) return files;
  // How many files carry each name, and the file when it is the only one: an entry names one file or none.
  const byName = new Map<string, { file: FileInfo; count: number }>();
  for (const file of files) {
    const held = byName.get(file.name);
    if (held) held.count++;
    else byName.set(file.name, { file, count: 1 });
  }
  const named: FileInfo[] = [];
  const namedNames = new Set<string>();
  for (const entry of entries) {
    const held = entry.name === undefined ? undefined : byName.get(entry.name);
    if (held?.count !== 1 || namedNames.has(held.file.name) || !isImageFile(held.file))
      return files;
    named.push(held.file);
    namedNames.add(held.file.name);
  }
  const namedBlobs = new Set(named.map((file) => file.blob));
  return [...named, ...files.filter((file) => !namedBlobs.has(file.blob))];
}

function readFiles(value: unknown): FileInfo[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((f): FileInfo[] => {
    const blob = isRecord(f) ? readBytesId(f.blob, 32) : undefined;
    if (
      !isRecord(f) ||
      blob === undefined ||
      !Number.isSafeInteger(f.size) ||
      (f.size as number) < 0
    )
      return [];
    return typeof f.type === "string" && typeof f.name === "string"
      ? [{ blob, size: f.size as number, type: f.type, name: f.name }]
      : [];
  });
}

// What the content `value` of a row says, `json` being its text.
function bodyOf(name: RowName, value: unknown, json: string): Body {
  switch (name) {
    case "prompt":
      return { is: "prompt", text: (value as Content<"prompt">).text };
    case "text": {
      const { markdown, say, title } = value as Content<"text">;
      if (title !== undefined) return { is: "file", title };
      return markdown === undefined
        ? { is: "unreadable" }
        : { is: "text", markdown, ...(say !== undefined && { say }) };
    }
    case "closing": {
      const { texts, ended, cut } = value as Content<"closing">;
      return { is: "closing", texts, ...(ended && { ended }), ...(cut && { cut }) };
    }
    case "piece": {
      const { at, markdown } = value as Content<"piece">;
      return { is: "piece", at, markdown };
    }
    case "line": {
      const line = value as Content<"line">;
      if (line.of !== undefined) return { is: "image", line: line.of };
      if (line.scheduledAt !== undefined) return { is: "run", at: line.scheduledAt };
      return { is: "line", at: line.at, fields: lineOf(line) };
    }
    case "line-change":
      return { is: "line-change", change: value as Record<string, unknown> };
    case "change": {
      const { markdown, withdrawn } = value as Content<"change">;
      return {
        is: "change",
        withdrawn: withdrawn === true,
        ...(markdown !== undefined && { markdown }),
      };
    }
    case "request": {
      const { at, title, request } = value as Content<"request">;
      const type = request?.type;
      return { is: "request", at, title, ...(type !== undefined && { type }), json };
    }
    case "decision":
      return { is: "decision", type: (value as Content<"decision">).answer.type, json };
    case "outcome": {
      const { withdrawn, answered, markdown } = value as Content<"outcome">;
      return {
        is: "outcome",
        withdrawn: withdrawn === true,
        answered: answered === true,
        ...(markdown !== undefined && { markdown }),
      };
    }
    case "started":
      return { is: "started" };
    case "not-run": {
      const { why } = value as Content<"not-run">;
      return { is: "not-run", ...((why === "removed" || why === "newer-bot") && { why }) };
    }
    case "ended": {
      const { ended } = value as Content<"ended">;
      return { is: "ended", ...(ended && { ended }) };
    }
    case "work-done": {
      const { duration, durationMs, session, usage } = value as Content<"work-done">;
      const read = readSessionUsage(usage);
      return {
        is: "work-done",
        ...(duration !== undefined && duration !== "" && { duration }),
        ...(durationMs !== undefined && { durationMs }),
        ...(session !== undefined && { session }),
        ...(read && { usage: read }),
      };
    }
    case "control": {
      const { do: act, panel } = value as Content<"control">;
      return {
        is: "control",
        ...(act !== undefined && { do: act }),
        ...(panel !== undefined && { panel }),
      };
    }
    case "control-answer": {
      const { markdown, unknown } = value as Content<"control-answer">;
      return {
        is: "control-answer",
        ...(typeof markdown === "string" && { markdown }),
        ...(unknown && { unknown }),
      };
    }
    default:
      return { is: "other" };
  }
}

/** The channel a panel's request names in its `about`. */
const aboutChannel = (about: unknown): string | undefined =>
  isRecord(about) && typeof about.channel === "string" ? about.channel : undefined;

/** The link's tag of a field message, with the value of `content`; `undefined` for a tag that names no slot. */
function readFieldTag(
  tag: unknown,
  content: string | undefined,
  // The content as the header's row has already read it, which a slot of that row does not read again.
  row: RowName | undefined,
  already: ReturnType<typeof readItem> | undefined,
): MessageField | undefined {
  if (!isRecord(tag)) return undefined;
  const { slot } = tag;
  if (!isFieldSlot(slot)) return undefined;
  const kind = tag.senderKind === "app" || tag.senderKind === "bot" ? tag.senderKind : undefined;
  const read = slot === row || content === undefined ? already : readItem(slot, content, "app");
  // A state of a later version's word is one this version does not read: the thread's state is unknown, not any it knows.
  const value =
    read?.is === "read" &&
    (slot !== "state" || (read.value as Content<"state">).state !== undefined)
      ? ({ slot, ...read.value } as FieldValue)
      : undefined;
  return {
    slot,
    ...(kind && { senderKind: kind }),
    opened: content !== undefined,
    ...(value && { value }),
  };
}

/**
 * A view the link delivered (`{do: "message", ...}`), or `undefined` when it is not one, and for an information item this version does
 * not know, by its topic or by a field it must not skip (a thread's field and a start are kept then, unread).
 */
export function readMessage(view: unknown): Message | undefined {
  if (!isRecord(view) || view.do !== "message") return undefined;
  const { position, type, topic } = view;
  const channel = readBytesId(view.channel, 32);
  const sender = readBytesId(view.sender, 32);
  const name = readBytesId(view.name, 16);
  const time = jsonNumber(view.time);
  const stepped = jsonNumber(view.stepped);
  if (
    !Number.isSafeInteger(position) ||
    !Number.isSafeInteger(type) ||
    !Number.isSafeInteger(topic) ||
    !channel ||
    !sender ||
    !name ||
    time === undefined
  )
    return undefined;
  const to = readBytesId(view.to, 32);
  const closes = view.closes === true;
  const row = rowOf({ type: type as number, topic: topic as number, closes, to });
  // An information item of a topic this version does not know says nothing (messages design 11); with `closes` its header still ends
  // what it names (design 6).
  const info = isInfo({ type: type as number });
  if (row === undefined && !closes && info) return undefined;
  const header = readRef(view.thread);
  const thread = header && refKey(header);
  const files = readFiles(view.files);
  const bytes = typeof view.text === "string" ? view.text : undefined;
  const re = readRef(view.re);
  const read = row !== undefined && bytes !== undefined ? readItem(row, bytes, "app") : undefined;
  // Unknown to this version (design 11): an information item says nothing, any other asks for a newer Pardner.
  const newer = row === undefined || read?.is === "unknown";
  const value = read?.is === "read" ? read.value : undefined;
  // The codec reads the text itself: it skips a key it does not know however deep that nests, where `parseObject` gives the whole
  // body up, so a content that reads has opened.
  const opened = value !== undefined || parseObject(bytes) !== undefined;
  const field = readFieldTag(view.field, bytes, row, read);
  // Two are kept all the same, unread: a field of a thread, which locks what would write over it (the note, the state), and a
  // start, whose header names the prompt it answers (design 6).
  if (read?.is === "unknown" && info && !closes && !field && row !== "started") return undefined;
  const answer =
    row === "control-answer" ? (value as Content<"control-answer"> | undefined) : undefined;
  const settings = answer?.settings && threadSettings(answer.settings);
  const panelChannel =
    row === "control" ? aboutChannel((value as Content<"control"> | undefined)?.about) : undefined;
  const channelState =
    row === "channel" && value !== undefined
      ? readChannelState(value as Content<"channel">)
      : undefined;
  const images =
    row === "prompt" || row === "text" ? (value as Content<"text"> | undefined) : undefined;
  return {
    item: "message",
    position: position as number,
    channel,
    sender,
    name,
    key: sender + name,
    time,
    type: type as number,
    topic: topic as number,
    ...(row !== undefined && { row }),
    closes,
    ...(to !== undefined && { to }),
    ...(re && { re }),
    ...(thread !== undefined && { thread }),
    body:
      row !== undefined && value !== undefined
        ? bodyOf(row, value, bytes as string)
        : { is: "unreadable", ...(newer && !info && { newer: true as const }) },
    opened,
    // The body writes its files by blob id, so the order the owner placed the images in is the content's `images`.
    files: images ? placed(files, images) : files,
    noSession:
      answer?.session === false ||
      ((row === "closing" || row === "ended") &&
        (value as Content<"closing" | "ended"> | undefined)?.session === false),
    ...(answer?.bind && { bind: answer.bind }),
    ...(channelState && { channelState }),
    ...(answer?.defaults && { defaults: answer.defaults }),
    ...(settings && { settings }),
    ...(panelChannel !== undefined && { panelChannel }),
    ...(answer?.modified !== undefined && { modified: answer.modified }),
    ...(field && { field }),
    ...(view.alone === true && { alone: true }),
    // A thread with no change of a step has 0, which is no time.
    ...(stepped !== undefined && stepped > 0 && { stepped }),
  };
}
