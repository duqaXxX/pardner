/**
 * A message as the screens read it (app data design, 4.1 and 6): the link's view, with its body read once by kind (relay chat module design,
 * 3.7 and 3.8). What the body does not say is `unreadable`, never a throw: the text comes from another device and is checked here as data.
 */

import type { ThreadStep } from "../../../../src/protocol/bot-state.ts";
import {
  BIND_STATES,
  type BindState,
  defaultsOf,
  readState,
} from "../../../../src/protocol/bot-state.ts";
import {
  FIELD_SLOTS,
  type FieldSlot,
  type FieldValue,
  readField,
  settingsOf,
} from "../../../../src/protocol/fields.ts";
import { readImageList } from "../../../../src/protocol/image-list.ts";
import {
  KIND_ANSWER,
  KIND_ARRANGEMENT,
  KIND_BUILD,
  KIND_CHANNEL_NAME,
  KIND_CUT,
  KIND_DEVICE_NAME,
  KIND_EDIT,
  KIND_PART,
  KIND_PERSON_NAME,
  KIND_PROFILE,
  KIND_PROMPT,
  KIND_REPLY,
  KIND_REQUEST,
  KIND_START,
  KIND_STATE,
  KIND_TEXT,
  KIND_UNREAD,
} from "../../../../src/protocol/kinds.ts";
import {
  type Hex,
  isRecord,
  jsonNumber,
  parseObject,
  type Ref,
  readBytesId,
  readHex,
  readRef,
  refKey,
  refOfKey,
} from "./ids.ts";
import { type SessionChoice, type ThreadSettings, threadSettings } from "./session-settings.ts";
import { readSessionText, type SessionText } from "./session-text.ts";

export type LineStatus = "pending" | "in_progress" | "complete" | "error";
const STATUSES: readonly unknown[] = ["pending", "in_progress", "complete", "error"];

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

/** The kinds of step a line can be (#608). */
const LINE_KINDS = ["shell", "read", "write", "skill", "agent", "message"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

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
  /** The type of the agent whose line it is: only a newer bot writes it, on every agent's line. */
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
  /** The line runs or ran in the background. An older bot writes none: `backgroundWords` then reads the rest of the line. */
  readonly background?: true;
  /** What the row shows when opened; only a newer bot writes it. */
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

/** The failures of a line's body: the well-formed ones, at most `HOOK_ROWS`; none when no one is. */
function readFailures(value: unknown): HookFailure[] {
  if (!Array.isArray(value)) return [];
  const failures: HookFailure[] = [];
  for (const each of value) {
    if (!isRecord(each) || failures.length === HOOK_ROWS) continue;
    const { title, line, text, count } = each;
    if (typeof title === "string" && typeof line === "string" && typeof text === "string")
      if (typeof count === "number" && Number.isInteger(count) && count > 0)
        failures.push({ title, line, text, count });
  }
  return failures;
}

// A string of line ends alone draws nothing.
const words = (value: unknown) =>
  typeof value === "string" && /[^\r\n]/.test(value) ? value : undefined;

/** A line's detail, the well-formed parts of it; none when it holds no text to show. */
function readDetail(value: unknown): LineDetail | undefined {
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

/** The longest `run` the window's request takes (`app/host-interface.ts`). */
const MOST_RUN = 256;

/** A line's fields as a message's body holds them, which the answer of the `agent` panel holds too; undefined for no line. */
export function readLine(o: unknown): LineFields | undefined {
  if (!isRecord(o) || typeof o.title !== "string" || !STATUSES.includes(o.status)) return undefined;
  const preview = readPreview(o.preview);
  const detail = readDetail(o.detail);
  const hookFailures = readFailures(o.hookFailures);
  const startedAt = jsonNumber(o.startedAt);
  const fold =
    Array.isArray(o.fold) && o.fold.length === 2 && o.fold.every((word) => typeof word === "string")
      ? { one: o.fold[0] as string, many: o.fold[1] as string }
      : undefined;
  const kind = LINE_KINDS.find((known) => known === o.kind);
  return {
    title: o.title,
    status: o.status as LineStatus,
    ...(typeof o.details === "string" && { details: o.details }),
    ...(typeof o.output === "string" && { output: o.output }),
    task: o.task === true,
    message: o.message === true,
    calls: Math.trunc(jsonNumber(o.calls) ?? 0),
    ...(preview && { preview }),
    ...(startedAt !== undefined && { startedAt }),
    ...(typeof o.agent === "string" && { agent: o.agent }),
    ...(typeof o.agentType === "string" && { agentType: o.agentType }),
    ...(typeof o.model === "string" && { model: o.model }),
    ...(typeof o.effort === "string" && { effort: o.effort }),
    ...(hookFailures.length > 0 && { hookFailures }),
    ...(typeof o.path === "string" && { path: o.path }),
    ...(fold && { fold }),
    ...(kind && { kind }),
    ...(o.denied === true && { denied: true as const }),
    ...(o.step === true && { step: true as const }),
    ...(o.background === true && { background: true as const }),
    ...(detail && { detail }),
    ...(typeof o.run === "string" && o.run !== "" && o.run.length <= MOST_RUN && { run: o.run }),
  };
}

/** The words the app's controls send without a value. */
const CONTROL_WORDS: ReadonlySet<string> = new Set([
  "/stop",
  "/bypass on",
  "/bypass off",
  "/plan on",
  "/plan off",
]);
/** The words the app's controls send with one value. */
const VALUE_WORDS: ReadonlySet<string> = new Set(["/model", "/effort", "/advisor"]);
const BIND_PREFIX = "/bind ";

/** The word an earlier release sent to ask the bot what a channel's new threads start with: `/model` alone, at the top of a channel; history still holds it, so it stays a control there. In a thread a bare `/model` is the agent's own. */
export const ASKS_DEFAULTS = "/model";

/** Whether `text` is `/bind` with a path that is not all blanks: the path is everything after the first space, blanks inside it included. */
export const isBind = (text: string) =>
  text.startsWith(BIND_PREFIX) && !/^\p{White_Space}*$/u.test(text.slice(BIND_PREFIX.length));

/** Whether `text` is a control word: one of the fixed words, `/bind` with a path, or `/model`, `/effort` or `/advisor` with one value. */
export function isControlWord(text: string): boolean {
  if (CONTROL_WORDS.has(text) || isBind(text)) return true;
  const parts = text.split(" ");
  return parts.length === 2 && VALUE_WORDS.has(parts[0] ?? "") && parts[1] !== "";
}

/** Whether a prompt's content fields mark a control: the flag is a JSON boolean (`1` is not one) and the text is a control word. `inThread` is whether its header names a thread. */
export function holdsControl(
  fields: Record<string, unknown> | undefined,
  inThread: boolean,
): boolean {
  const text = fields?.text;
  return (
    fields?.control === true &&
    typeof text === "string" &&
    (isControlWord(text) || (text === ASKS_DEFAULTS && !inThread))
  );
}

/** Whether the bot's answer to this word is hidden whatever it says: `/stop`'s effect is seen elsewhere. A word that changes a value has its confirmation read and not drawn, and its refusal drawn. */
export const hidesAnswer = (text: string): boolean => text === "/stop";

/** Whether the word changes the model, the effort, the advisor or the mode of a thread or of a channel's new threads: `/stop` and `/bind` do not. */
export const changesSettings = (text: string): boolean => text !== "/stop" && !isBind(text);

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

/** What a body says, by kind. Requests and replies keep their JSON as written: the screen of questions and approvals reads it. */
export type Body =
  /** Kind 1: a text, `say` being how a bot asks it drawn (`notice`, `say`, `tell`), none for a person's. */
  | { readonly is: "text"; readonly markdown: string; readonly say?: string }
  /** Kind 2: a prompt of the owner's. */
  | { readonly is: "prompt"; readonly text: string }
  /** Kinds 6, 7: the bot cut the prompt named by `re`, or did not read it; `why` is `removed` when the content says its sender was removed, and any other value of the field is skipped. */
  | { readonly is: "cut" | "not-read"; readonly why?: "removed" }
  /** Kind 3: the bot started the prompt named by `re`; kinds 8, 12, 13: the bot's state, a build, a profile, nothing in the conversation; kinds 14 to 17: names and the arrangement, read elsewhere; a body that did not open. */
  | {
      readonly is: "start" | "state" | "build" | "profile" | "naming" | "unreadable";
    }
  /** Kind 4: a piece of the answer named by `re`, as it is written; kind 5: the whole answer to the prompt named by `re`. */
  | { readonly is: "part" | "answer"; readonly markdown: string }
  /** Kind 9: a question or an approval for the owner. */
  | {
      readonly is: "request";
      readonly title: string;
      readonly type?: string;
      readonly json: string;
    }
  /** Kind 10: the owner's answer to the request named by `re`. */
  | { readonly is: "reply"; readonly type?: string; readonly json: string }
  /** Kind 11: the request, or the bot's own text, named by `re` withdrawn or rewritten as `markdown`; a request also answered elsewhere. */
  | {
      readonly is: "edit";
      readonly withdrawn: boolean;
      readonly answered: boolean;
      readonly markdown?: string;
    }
  /** Kind 1 with `say` "file": the bot sent a file, which is the message's one blob; `title` is its name. */
  | { readonly is: "file"; readonly title: string }
  /** Kind 1 with `say` "image" and a `line` of 16 bytes: the images a call's result held, which are the message's files; `line` is the name of the line they belong to. */
  | { readonly is: "image"; readonly line: Hex }
  /** Kind 1 with `say` "task": a line of the turn, as its first sight; kind 11 whose body holds a `task`: the line named by `re`, as it stands now. */
  | { readonly is: "line" | "line-edit"; readonly fields: LineFields };

/** The folder a bot's answer to `/bind` says the channel is bound to, and whether the bot can use it (channel folder design, 1). */
export interface Bind {
  readonly folder: string;
  readonly state: BindState;
  /** Whether the bind took effect (true), or the reply only carries the stored folder (false); absent from a bot older than the field. */
  readonly applied?: boolean;
}

/** The `bind` of a kind 1 content; `undefined` unless it is an object with a folder and one of the four states: the text is then drawn alone. */
function readBind(value: unknown): Bind | undefined {
  if (!isRecord(value) || typeof value.folder !== "string") return undefined;
  const state = BIND_STATES.find((known) => known === value.state);
  if (!state) return undefined;
  // Only a JSON boolean is `applied`: any other value is skipped alone, and the bind reads as an older bot's.
  return {
    folder: value.folder,
    state,
    ...(typeof value.applied === "boolean" && { applied: value.applied }),
  };
}

/** The file a thread's session writes, and since when (the bot's clock). */
export type FileStep = Readonly<Pick<ThreadStep, "path" | "at">>;

/**
 * A channel's setup and defaults as its bot's kind 8 says them (paged-history design 4.8), read by the protocol's codec (`readState`):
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

function readChannelState(content: string): ChannelState | undefined {
  const read = readState(content);
  if (!read.ok) return undefined;
  const { folder, state, defaults, working, steps, unbound, github, repository } = read.value;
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
  readonly kind: number;
  readonly to?: Hex;
  readonly re?: Ref;
  /** The thread the header names, the key of its opening prompt's reference; absent for one that opens a thread or has none. */
  readonly thread?: string;
  readonly body: Body;
  /** Whether the content opened as a JSON object: false for one this device cannot open, whose header thread is all that is known of its place. */
  readonly opened: boolean;
  readonly files: readonly FileInfo[];
  /** The name of the bot's answer to this prompt (kind 2): the store computes it once, before the fold (`answer-name.ts`). */
  readonly answerName?: Hex;
  /** A kind 5 that says its prompt's thread holds no session (`"session": false`): the prompt was answered as a word, or refused. */
  readonly noSession: boolean;
  /** A kind 1 that carries a bind field (the bot's answer to `/bind`). */
  readonly bind?: Bind;
  /** A kind 8 whose content reads as a channel's state; absent for any other message and for a state the codec refuses. */
  readonly channelState?: ChannelState;
  /** A kind 1 whose `say` is `turn-end` (or `footer`, an earlier bot's word for it), `title`, `run` or `next`: what the session's bot says around its turn. It is still a `text` body, drawn so when it comes from anyone but the session's bot. */
  readonly sessionText?: SessionText;
  /** A kind 2 whose content says `"control": true` with one of the words the app's controls send. Whether it is the owner's is the reading's to decide: the prompt is never drawn. */
  readonly control: boolean;
  /** A kind 1 with a `defaults` field: what the bot's answer to a channel's word says new threads start with. */
  readonly defaults?: SessionChoice;
  /** A kind 1 with a `settings` field: what the bot's line to a thread's word, or its turn-end message, says the session runs with. */
  readonly settings?: ThreadSettings;
  /** A kind 1 with an `answers` field: the owner's message that held the word this line of the bot's answers; absent when the field does not read as a message's id. */
  readonly answers?: Ref;
  /** A kind 2 whose content says `"open": true`: a click on a call's path, which the bot answers with the file. It is never drawn. */
  readonly open: boolean;
  /** A kind 2 whose content has a string `panel`: a panel's request, which no screen draws from any sender. */
  readonly panel?: string;
  /** The channel a panel's request says it was asked from (`about.channel`), which its own channel, the Panels one, does not. */
  readonly panelChannel?: string;
  /** A kind 5 that names the time the file it carries was last changed, on the bot's clock. */
  readonly modified?: number;
  /** A field message of its thread, opened or not: it holds a value of the thread and is read as no other message is. */
  readonly field?: MessageField;
}

/** The reference of a message: its sender and its name. */
export const refOf = (message: Message): Ref => ({ device: message.sender, name: message.name });

/** A text with `say` `notice`: a small line of the daemon's own (`Stopped.`), which the screens draw as a system event when a bot wrote it. */
export const isNotice = (message: Message): boolean =>
  message.body.is === "text" && message.body.say === "notice";

/** Whether a thread's hint stands when this message of the session's bot comes after it: a work's end and a title. */
export const leavesHint = (message: Message): boolean =>
  message.sessionText?.is === "turn-end" || message.sessionText?.is === "title";

/**
 * `files` with the images the content's `images` names first, in the order of its entries, then the others as they were; `files` as they were when
 * the list is malformed (`readImageList`, the rules the bot reads it by: a first-form list needs a `text`, which a kind 1's content does not have) or an
 * entry's `name` is not the name of exactly one file of the message, of an image type, which no other entry names. A prompt and a text to people
 * (kind 1) both carry it.
 */
function placed(
  files: readonly FileInfo[],
  fields: Record<string, unknown> | undefined,
): readonly FileInfo[] {
  const entries = readImageList(
    fields?.images,
    typeof fields?.text === "string" ? fields.text : undefined,
  );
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

function bodyOf(kind: number, o: Record<string, unknown>, text: string): Body {
  const markdown = str(o.markdown);
  switch (kind) {
    case KIND_TEXT: {
      if (o.say === "file")
        return typeof o.title === "string" ? { is: "file", title: o.title } : { is: "unreadable" };
      if (o.say === "image") {
        const line = readHex(o.line, 16);
        return line === undefined ? { is: "unreadable" } : { is: "image", line };
      }
      if (o.say === "task") {
        const fields = readLine(o.task);
        return fields ? { is: "line", fields } : { is: "unreadable" };
      }
      return markdown === undefined
        ? { is: "unreadable" }
        : { is: "text", markdown, ...(typeof o.say === "string" && { say: o.say }) };
    }
    case KIND_PROMPT:
      return typeof o.text === "string" ? { is: "prompt", text: o.text } : { is: "unreadable" };
    case KIND_START:
      return { is: "start" };
    case KIND_PART:
      return markdown === undefined ? { is: "unreadable" } : { is: "part", markdown };
    case KIND_ANSWER:
      return markdown === undefined ? { is: "unreadable" } : { is: "answer", markdown };
    case KIND_CUT:
      return { is: "cut", ...(o.why === "removed" && { why: "removed" as const }) };
    case KIND_UNREAD:
      return { is: "not-read", ...(o.why === "removed" && { why: "removed" as const }) };
    case KIND_STATE:
      return { is: "state" };
    case KIND_REQUEST: {
      const type = isRecord(o.request) ? str(o.request.type) : undefined;
      return typeof o.title === "string" && isRecord(o.request)
        ? { is: "request", title: o.title, ...(type !== undefined && { type }), json: text }
        : { is: "unreadable" };
    }
    case KIND_REPLY: {
      const type = isRecord(o.answer) ? str(o.answer.type) : undefined;
      return isRecord(o.answer)
        ? { is: "reply", ...(type !== undefined && { type }), json: text }
        : { is: "unreadable" };
    }
    case KIND_EDIT: {
      if (isRecord(o.task)) {
        const fields = readLine(o.task);
        return fields ? { is: "line-edit", fields } : { is: "unreadable" };
      }
      return {
        is: "edit",
        withdrawn: o.withdrawn === true,
        answered: o.answered === true,
        ...(markdown !== undefined && { markdown }),
      };
    }
    case KIND_BUILD:
      return { is: "build" };
    case KIND_PROFILE:
      return { is: "profile" };
    case KIND_CHANNEL_NAME:
    case KIND_PERSON_NAME:
    case KIND_DEVICE_NAME:
    case KIND_ARRANGEMENT:
      return { is: "naming" };
    default:
      return { is: "unreadable" };
  }
}

/** The channel a panel's request names in its `about`. */
const aboutChannel = (about: unknown): string | undefined =>
  isRecord(about) && typeof about.channel === "string" ? about.channel : undefined;

/** The link's tag of a field message, with the value of `content`; `undefined` for a tag that names no slot. */
function readFieldTag(tag: unknown, content: string | undefined): MessageField | undefined {
  if (!isRecord(tag)) return undefined;
  const slot = FIELD_SLOTS.find((known) => known === tag.slot);
  if (!slot) return undefined;
  const kind = tag.senderKind === "app" || tag.senderKind === "bot" ? tag.senderKind : undefined;
  const read = content === undefined ? undefined : readField(slot, content);
  const value = read?.ok ? read.value : undefined;
  return {
    slot,
    ...(kind && { senderKind: kind }),
    opened: content !== undefined,
    ...(value && { value }),
  };
}

/** A view the link delivered (`{do: "message", ...}`), or `undefined` when it is not one. */
export function readMessage(view: unknown): Message | undefined {
  if (!isRecord(view) || view.do !== "message") return undefined;
  const { position, kind } = view;
  const channel = readBytesId(view.channel, 32);
  const sender = readBytesId(view.sender, 32);
  const name = readBytesId(view.name, 16);
  const time = jsonNumber(view.time);
  if (
    !Number.isSafeInteger(position) ||
    !Number.isSafeInteger(kind) ||
    !channel ||
    !sender ||
    !name ||
    time === undefined
  )
    return undefined;
  const header = readRef(view.thread);
  const thread = header && refKey(header);
  const held = readFiles(view.files);
  const bytes = typeof view.text === "string" ? view.text : undefined;
  const fields = parseObject(bytes);
  const k = kind as number;
  const re = readRef(view.re);
  const to = readBytesId(view.to, 32);
  const defaults = k === KIND_TEXT ? defaultsOf(fields?.defaults) : undefined;
  const line = k === KIND_TEXT ? settingsOf(fields?.settings) : undefined;
  const settings = line && threadSettings(line);
  const bind = k === KIND_TEXT ? readBind(fields?.bind) : undefined;
  const answers =
    k === KIND_TEXT && typeof fields?.answers === "string" ? refOfKey(fields.answers) : undefined;
  const sessionText = k === KIND_TEXT && fields ? readSessionText(fields) : undefined;
  // The codec reads the text itself: it skips a key it does not know however deep that nests, where `parseObject` gives the whole
  // body up, so a state that reads has opened.
  const channelState =
    k === KIND_STATE && bytes !== undefined ? readChannelState(bytes) : undefined;
  const opened = fields ?? (channelState && {});
  const modified = k === KIND_ANSWER ? jsonNumber(fields?.modified) : undefined;
  const field = readFieldTag(view.field, bytes);
  const panelChannel = k === KIND_PROMPT && fields?.panel ? aboutChannel(fields.about) : undefined;
  return {
    item: "message",
    position: position as number,
    channel,
    sender,
    name,
    key: sender + name,
    time,
    kind: k,
    ...(to !== undefined && { to }),
    ...(re && { re }),
    ...(thread !== undefined && { thread }),
    body: opened && bytes !== undefined ? bodyOf(k, opened, bytes) : { is: "unreadable" },
    opened: opened !== undefined,
    // The body writes its files by blob id, so the order the owner placed the images in is the content's `images`.
    files: k === KIND_PROMPT || k === KIND_TEXT ? placed(held, fields) : held,
    noSession: k === KIND_ANSWER && fields?.session === false,
    ...(bind && { bind }),
    ...(channelState && { channelState }),
    ...(sessionText && { sessionText }),
    control: k === KIND_PROMPT && holdsControl(fields, thread !== undefined),
    ...(defaults && { defaults }),
    ...(settings && { settings }),
    ...(answers && { answers }),
    open: k === KIND_PROMPT && fields?.open === true,
    ...(k === KIND_PROMPT && typeof fields?.panel === "string" && { panel: fields.panel }),
    ...(panelChannel !== undefined && { panelChannel }),
    ...(modified !== undefined && { modified }),
    ...(field && { field }),
  };
}
