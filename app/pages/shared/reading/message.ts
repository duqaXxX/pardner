/**
 * A message as the screens read it (app data design, 4.1 and 6): the link's view, with its body read once by kind (relay chat module design,
 * 3.7 and 3.8). What the body does not say is `unreadable`, never a throw: the text comes from another device and is checked here as data.
 */
import type { FieldSlot, FieldValue } from "../../../../src/protocol/fields.ts";
import { fits, hidden, hiddenInName } from "./code-points.ts";
import { FIELD_SLOTS, readFieldContent } from "./field-content.ts";
import {
  BYTE_ORDER_MARK,
  type Hex,
  isRecord,
  jsonInteger,
  jsonNumber,
  parseObject,
  type Ref,
  readBytesId,
  readHex,
  readRef,
  refKey,
  refOfKey,
} from "./ids.ts";
import {
  readChoice,
  readThreadSettings,
  type SessionChoice,
  type ThreadSettings,
} from "./session-settings.ts";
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

/** A hook of the owner's that failed on a call, as the bot writes it (`HookFailure`): the row's title and last line, and all it said. */
export interface HookFailure {
  readonly title: string;
  readonly line: string;
  readonly text: string;
  readonly count: number;
}

/** The most rows a line draws: five distinct failures and the row that counts the rest. */
const HOOK_ROWS = 6;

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
  /** The words the line's tool folds finished calls by. */
  readonly fold?: LineFold;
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

function readLine(o: unknown): LineFields | undefined {
  if (!isRecord(o) || typeof o.title !== "string" || !STATUSES.includes(o.status)) return undefined;
  const preview = readPreview(o.preview);
  const hookFailures = readFailures(o.hookFailures);
  const startedAt = jsonNumber(o.startedAt);
  const fold =
    Array.isArray(o.fold) && o.fold.length === 2 && o.fold.every((word) => typeof word === "string")
      ? { one: o.fold[0] as string, many: o.fold[1] as string }
      : undefined;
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
export const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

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
  /** Kind 11: the request named by `re` withdrawn, answered elsewhere, or rewritten as `markdown`. */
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
  readonly state: "usable" | "untrusted" | "missing" | "unreadable";
  /** Whether the bind took effect (true), or the reply only carries the stored folder (false); absent from a bot older than the field. */
  readonly applied?: boolean;
}
const BIND_STATES: readonly unknown[] = ["usable", "untrusted", "missing", "unreadable"];

/** The `bind` of a kind 1 content; `undefined` unless it is an object with a folder and one of the four states: the text is then drawn alone. */
function readBind(value: unknown): Bind | undefined {
  if (!isRecord(value) || typeof value.folder !== "string" || !BIND_STATES.includes(value.state))
    return undefined;
  // Only a JSON boolean is `applied`: any other value is skipped alone, and the bind reads as an older bot's.
  return {
    folder: value.folder,
    state: value.state as Bind["state"],
    ...(typeof value.applied === "boolean" && { applied: value.applied }),
  };
}

/**
 * A channel's setup and defaults as its bot's kind 8 says them (paged-history design 4.8), read as the protocol's codec reads it (`readState`,
 * `src/protocol/bot-state.ts`): a known field that does not read leaves the whole item unread.
 */
export interface ChannelState {
  /** The folder and its state; `applied` is no part of a state. */
  readonly bind: Bind;
  readonly defaults: SessionChoice;
  /** The threads the bot works on beyond a prompt's own turn, by their key. */
  readonly working: ReadonlySet<string>;
  /** The bot removed the channel's folder (`/unbind`): `bind.folder` is the last one it had, and the bot is not set up here until a `/bind`. */
  readonly unbound: boolean;
  /** The bot found a GitHub remote for the folder or for a direct subfolder of it: the GitHub tab shows only then. A bot that does not write the field says no. */
  readonly github: boolean;
}
const MOST_WORKING = 64;

/** A thread's root in `working`: its sender's 64 lowercase hex digits and its name's 32. */
const isRoot = (root: unknown): root is { sender: Hex; name: Hex } =>
  isRecord(root) &&
  typeof root.sender === "string" &&
  /^[0-9a-f]{64}$/.test(root.sender) &&
  typeof root.name === "string" &&
  /^[0-9a-f]{32}$/.test(root.name);

function readChannelState(o: Record<string, unknown>): ChannelState | undefined {
  const state = o.state;
  const defaults = readChoice(o.defaults);
  if (
    typeof o.folder !== "string" ||
    !fits(o.folder, 1, 1_024, hidden) ||
    !BIND_STATES.includes(state) ||
    !defaults
  )
    return undefined;
  if (!fits(defaults.model, 1, 128, hiddenInName) || !fits(defaults.effort, 1, 32, hiddenInName))
    return undefined;
  if (defaults.advisor !== undefined && !fits(defaults.advisor, 1, 128, hiddenInName))
    return undefined;
  if (!Array.isArray(o.working) || o.working.length > MOST_WORKING || !o.working.every(isRoot))
    return undefined;
  // An optional JSON boolean, as the codec reads it: any other value (`null` too) leaves the whole item unread, where `applied` of an answer is skipped alone.
  const flag = (value: unknown) =>
    value === undefined ? false : typeof value === "boolean" ? value : undefined;
  const unbound = flag(o.unbound);
  const github = flag(o.github);
  if (unbound === undefined || github === undefined) return undefined;
  const working = new Set(o.working.map(({ sender, name }) => refKey({ device: sender, name })));
  return {
    bind: { folder: o.folder, state: state as Bind["state"] },
    defaults,
    working,
    unbound,
    github,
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
 * `files` with the images a prompt's `images` names first, in the order of its entries, then the others as they were; `files` as they were when any
 * entry is malformed (the bot's rules of `images`: a list of `{at, sha256}` with `at` an integer inside the text and on no half of a surrogate pair,
 * offsets rising, `sha256` 64 lowercase hex digits) or its `name` is not the name of exactly one file of the message, of an image type, which no other entry names.
 */
function placed(
  files: readonly FileInfo[],
  fields: Record<string, unknown> | undefined,
): readonly FileInfo[] {
  const list = fields?.images;
  const text = fields?.text;
  if (!Array.isArray(list) || typeof text !== "string") return files;
  // How many files carry each name, and the file when it is the only one: an entry names one file or none.
  const byName = new Map<string, { file: FileInfo; count: number }>();
  for (const file of files) {
    const held = byName.get(file.name);
    if (held) held.count++;
    else byName.set(file.name, { file, count: 1 });
  }
  const named: FileInfo[] = [];
  const namedNames = new Set<string>();
  let last = -1;
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const at = jsonInteger(entry.at);
    if (
      at === undefined ||
      at <= last ||
      at > text.length ||
      typeof entry.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.sha256)
    )
      return files;
    // A marker between the two halves of a surrogate pair.
    const lead = text.charCodeAt(at - 1);
    const trail = text.charCodeAt(at);
    if (
      at > 0 &&
      at < text.length &&
      lead >= 0xd800 &&
      lead <= 0xdbff &&
      trail >= 0xdc00 &&
      trail <= 0xdfff
    )
      return files;
    const held = typeof entry.name === "string" ? byName.get(entry.name) : undefined;
    if (held?.count !== 1 || namedNames.has(held.file.name) || !IMAGE_TYPES.has(held.file.type))
      return files;
    last = at;
    named.push(held.file);
    namedNames.add(held.file.name);
  }
  // An entry that is no object is malformed too: the loop skipped it.
  if (named.length !== list.length) return files;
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
    case 1: {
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
    case 2:
      return typeof o.text === "string" ? { is: "prompt", text: o.text } : { is: "unreadable" };
    case 3:
      return { is: "start" };
    case 4:
      return markdown === undefined ? { is: "unreadable" } : { is: "part", markdown };
    case 5:
      return markdown === undefined ? { is: "unreadable" } : { is: "answer", markdown };
    case 6:
      return { is: "cut", ...(o.why === "removed" && { why: "removed" as const }) };
    case 7:
      return { is: "not-read", ...(o.why === "removed" && { why: "removed" as const }) };
    case 8:
      return { is: "state" };
    case 9: {
      const type = isRecord(o.request) ? str(o.request.type) : undefined;
      return typeof o.title === "string" && isRecord(o.request)
        ? { is: "request", title: o.title, ...(type !== undefined && { type }), json: text }
        : { is: "unreadable" };
    }
    case 10: {
      const type = isRecord(o.answer) ? str(o.answer.type) : undefined;
      return isRecord(o.answer)
        ? { is: "reply", ...(type !== undefined && { type }), json: text }
        : { is: "unreadable" };
    }
    case 11: {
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
    case 12:
      return { is: "build" };
    case 13:
      return { is: "profile" };
    case 14:
    case 15:
    case 16:
    case 17:
      return { is: "naming" };
    default:
      return { is: "unreadable" };
  }
}

/** The link's tag of a field message, with the value of `content`; `undefined` for a tag that names no slot. */
function readFieldTag(tag: unknown, content: string | undefined): MessageField | undefined {
  if (!isRecord(tag) || !FIELD_SLOTS.includes(tag.slot as FieldSlot)) return undefined;
  const slot = tag.slot as FieldSlot;
  const kind = tag.senderKind === "app" || tag.senderKind === "bot" ? tag.senderKind : undefined;
  const value = content === undefined ? undefined : readFieldContent(slot, content);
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
  const defaults = k === 1 ? readChoice(fields?.defaults) : undefined;
  const settings = k === 1 ? readThreadSettings(fields?.settings) : undefined;
  const bind = k === 1 ? readBind(fields?.bind) : undefined;
  const answers =
    k === 1 && typeof fields?.answers === "string" ? refOfKey(fields.answers) : undefined;
  const sessionText = k === 1 && fields ? readSessionText(fields) : undefined;
  // The codec's `JSON.parse` refuses a leading byte order mark, which the system's reader skips.
  const channelState =
    k === 8 && fields && !bytes?.startsWith(BYTE_ORDER_MARK) ? readChannelState(fields) : undefined;
  const modified = k === 5 ? jsonNumber(fields?.modified) : undefined;
  const field = readFieldTag(view.field, bytes);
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
    body: fields && bytes !== undefined ? bodyOf(k, fields, bytes) : { is: "unreadable" },
    opened: fields !== undefined,
    // The body writes its files by blob id, so the order the owner placed the images in is the content's `images`.
    files: k === 2 ? placed(held, fields) : held,
    noSession: k === 5 && fields?.session === false,
    ...(bind && { bind }),
    ...(channelState && { channelState }),
    ...(sessionText && { sessionText }),
    control: k === 2 && holdsControl(fields, thread !== undefined),
    ...(defaults && { defaults }),
    ...(settings && { settings }),
    ...(answers && { answers }),
    open: k === 2 && fields?.open === true,
    ...(k === 2 && typeof fields?.panel === "string" && { panel: fields.panel }),
    ...(modified !== undefined && { modified }),
    ...(field && { field }),
  };
}
