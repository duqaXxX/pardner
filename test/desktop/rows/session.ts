/**
 * What the rows' tests build: a session of the bot opened by a prompt of alice's, read through
 * the reading model from the link's views. Each message is one second after the one before unless it names its time. Synthetic content.
 */
import assert from "node:assert/strict";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import type { Thread, WorkLine } from "../../../app/pages/shared/reading/thread.ts";
import {
  buildRows,
  failedCount,
  foldWords,
  type ThreadRow,
} from "../../../app/pages/shared/rows/thread-rows.ts";
import { isFieldSlot } from "../../../src/protocol/fields.ts";
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { CHANNEL, filled, hexOf, messageView } from "../reading/fixtures.ts";

export const ALICE = 2;
export const BOT = 3;
export const BOB = 7;
export const START = 1_700_000_000_000;

export const READ = ["Read {n} file", "Read {n} files"];
export const RAN = ["Ran {n} shell command", "Ran {n} shell commands"];
export const LISTED = ["Listed {n} directory", "Listed {n} directories"];
export const CALLED = ["Called {n} tool", "Called {n} tools"];
export const WROTE = ["Wrote {n} file", "Wrote {n} files"];
export const STARTED = ["Started {n} agent", "Started {n} agents"];
export const FINISHED = ["Finished {n} agent", "Finished {n} agents"];
export const WAITING = [
  "{n} agent waiting on background work",
  "{n} agents waiting on background work",
];
export const RESUMED = ["Resumed {n} agent", "Resumed {n} agents"];
export const RECEIVED = ["Received {n} message", "Received {n} messages"];

/** A reference as `[sender byte, name byte]`. */
export type Ref = [number, number];

export interface PutOptions {
  to?: number;
  re?: Ref;
  time?: number;
  files?: FileView[];
  /** The header names the session's thread. */
  inThread?: boolean;
  /** The header names this thread instead. */
  thread?: Ref;
  /** The message's name byte, where it is not its position. */
  name?: number;
  /** Whether it ends what its `re` names, for a row that may. */
  closes?: boolean;
  /** The link's tag of a field message. */
  field?: MessageView["field"];
  /** A step drawn from the copy alone. */
  alone?: true;
}

/** The fields of a line as the daemon writes them; a test names what it changes. */
export const task = (title: string, fields: Record<string, unknown> = {}) => ({
  title,
  status: "complete",
  details: null,
  output: null,
  task: false,
  message: false,
  calls: 0,
  preview: null,
  startedAt: null,
  ...fields,
});

export class Session {
  state: ReadingState = emptyReading();
  position = 1;
  readonly views: MessageView[] = [];
  readonly prompt: Ref;
  /** The start of the turn that answers `prompt`. */
  readonly turn: Ref;
  /** The start of the turn that answered the last word. */
  wordTurn?: Ref;
  readonly #turns = new Map<string, Ref>();
  /** The starts of the turns a message or an end closed. */
  readonly #closed = new Set<string>();

  constructor() {
    this.prompt = this.put("prompt", ALICE, { text: "go" }, { to: BOT });
    this.turn = this.put("started", BOT, {}, { re: this.prompt });
  }

  /** One message; `body` undefined is a content this device cannot open. */
  put(row: RowName, sender: number, body: object | undefined, options: PutOptions = {}): Ref {
    const at = this.position++;
    // As the link tags a field message of a thread: its slot, and its sender's kind of device.
    const threaded = options.inThread || options.thread !== undefined;
    const field =
      options.field ??
      (threaded && isFieldSlot(row)
        ? { slot: row, senderKind: sender === ALICE ? ("app" as const) : ("bot" as const) }
        : undefined);
    const view = messageView({
      row,
      text: body,
      sender,
      name: options.name ?? at,
      position: at,
      time: options.time ?? START + at * 1000,
      ...(options.to !== undefined && { to: options.to }),
      ...(options.re && { re: options.re }),
      ...(options.inThread && { thread: this.prompt }),
      ...(options.thread && { thread: options.thread }),
      ...(options.files && { files: options.files }),
      ...(field && { field }),
      ...(options.closes !== undefined && { closes: options.closes }),
      ...(options.alone && { alone: true }),
    });
    this.views.push(view);
    this.state = takeViews(this.state, [view]);
    const ref: Ref = [sender, options.name ?? at];
    if (row === "started" && options.re) this.#turns.set(keyOf(options.re), ref);
    if ((row === "closing" || row === "ended") && options.re) this.#closed.add(keyOf(options.re));
    return ref;
  }

  /** The start of the turn that answers `prompt`, which the bot's items of it name by `re`; put now where there is none. */
  turnOf(prompt: Ref): Ref {
    return this.#turns.get(keyOf(prompt)) ?? this.put("started", BOT, {}, { re: prompt });
  }

  /** A call's line, with the fold words unless `fold` is null. */
  call(title = "Bash: ls", fields: Record<string, unknown> = {}, fold: string[] | null = RAN): Ref {
    return this.line(title, { ...(fold && { fold }), ...fields });
  }

  /** A notice of the daemon's own as the bot writes it (#608): a closed task line marked `step`, with no tool name and no agent. */
  step(title: string, kind: string, fold: string[], fields: Record<string, unknown> = {}): Ref {
    return this.line(title, { task: true, step: true, kind, fold, ...fields });
  }

  /** A line with no fold words unless `fields` has them. */
  line(
    title: string,
    fields: Record<string, unknown> = {},
    options: Pick<PutOptions, "alone"> = {},
  ): Ref {
    return this.put(
      "line",
      BOT,
      { at: 0, ...task(title, fields) },
      { re: this.turn, inThread: true, ...options },
    );
  }

  /** The change that gives the line `ref` its newest fields, the last one when the line has ended. */
  edit(ref: Ref, title: string, fields: Record<string, unknown> = {}): void {
    const change = task(title, fields);
    const closes = change.status !== "pending" && change.status !== "in_progress";
    this.put("line-change", BOT, change, { re: ref, inThread: true, closes });
  }

  typed(text: string, from = ALICE, time?: number): Ref {
    return this.put("prompt", from, { text }, { to: BOT, inThread: true, ...(time && { time }) });
  }

  /** The thread's title as the bot writes it. */
  title(title: string): void {
    this.put("title", BOT, { title }, { inThread: true });
  }

  /** A text of the bot with a `say`. */
  say(say: string, markdown: string): void {
    this.put("text", BOT, { say, markdown }, { re: this.turn, inThread: true });
  }

  /** A text of the bot with no `say`: what its ordinary words are. */
  text(markdown: string): void {
    this.put("text", BOT, { markdown }, { re: this.turn, inThread: true });
  }

  /**
   * The closing message of the turn that answers the opening prompt. Once that turn is closed, of a turn no prompt opened: the
   * first end of a turn counts, so a later reply is another turn.
   */
  answer(markdown = "Done."): void {
    const re = this.#closed.has(keyOf(this.turn))
      ? this.put("started", BOT, {}, { inThread: true })
      : this.turn;
    this.put("closing", BOT, { texts: [markdown] }, { re, inThread: true });
  }

  /**
   * A piece of a turn no prompt opened, named `[BOT, name]`: each is the text after the ones before it, unless `at` says which
   * text it goes on, as the pieces of a text that streams do.
   */
  part(name: number, markdown = "Hello.", at?: number): void {
    const before = this.views.filter(
      (view) => view.topic === 1 && view.re?.name[0] === name,
    ).length;
    this.put("piece", BOT, { at: at ?? before, markdown }, { re: [BOT, name], inThread: true });
  }

  /** The channel's state as the bot writes it (kind 8), naming `step` as the file the thread writes. */
  channelState(step?: { path: string; at: number }, aside = false): void {
    const [sender, name] = this.prompt;
    this.put("channel", BOT, {
      folder: "/work",
      state: "usable",
      defaults: { model: "opus", effort: "high", mode: "normal" },
      working: aside ? [{ sender: hexOf(sender, 32), name: hexOf(name, 16) }] : [],
      ...(step && { steps: [{ sender: hexOf(sender, 32), name: hexOf(name, 16), ...step }] }),
    });
  }

  /** A scheduled run's line, as the bot writes it. */
  run(at = 1_763_999_940_000): void {
    this.put(
      "line",
      BOT,
      { at: 0, title: "Running scheduled task", status: "complete", scheduledAt: at },
      { re: this.turn, inThread: true },
    );
  }

  turnEnd(duration = "4s"): void {
    this.put("work-done", BOT, { duration }, { re: this.turn, inThread: true });
  }

  /** A message of the thread this device cannot open: it names its thread by `re` alone. */
  unreadable(from = ALICE, re: Ref = this.prompt, row: RowName = "text"): void {
    this.put(row, from, undefined, { re });
  }

  /** The image a call's result held: the line naming the call's, with the file. */
  image(line: Ref): void {
    const file = { blob: filled(7, 32), size: 10, type: "image/png", name: "image-1.png" };
    this.put(
      "line",
      BOT,
      { at: 0, title: "", status: "complete", of: hexOf(line[1], 16) },
      { re: this.turn, inThread: true, files: [file] },
    );
  }

  publishProfile(): void {
    this.state = takeProfile(this.state, {
      do: "profile",
      bot: filled(BOT, 32),
      profile: { name: "alpha" },
    });
  }

  get channel() {
    const channel = this.state.channels.get(hexOf(CHANNEL, 32));
    assert.ok(channel, "the channel is read");
    return channel;
  }

  get thread(): Thread {
    const thread = this.channel.threads.get(keyOf(this.prompt));
    assert.ok(thread, "the thread is read");
    return thread;
  }

  /** A prompt at the top of the channel that the bot answers as a word: no session. */
  word(text = "/help"): Ref {
    const word = this.put("prompt", ALICE, { text }, { to: BOT });
    this.wordTurn = this.put("started", BOT, {}, { re: word, thread: word });
    this.put("closing", BOT, { texts: [""], session: false }, { re: this.wordTurn, thread: word });
    return word;
  }

  /** The thread's first line. */
  get firstLine(): WorkLine {
    const line = this.thread.items.find((item) => item.item === "line");
    assert.ok(line, "a line");
    return line;
  }

  get rows(): readonly ThreadRow[] {
    return buildRows(
      this.thread,
      () => false,
      () => true,
    );
  }

  /** The thread's messages, without its answers and lines. */
  get messages() {
    return this.thread.items.filter((item) => item.item === "message");
  }
}

/** The key of a reference, as the model keys messages and threads. */
export const keyOf = ([sender, name]: Ref): string =>
  refKey({ device: hexOf(sender, 32), name: hexOf(name, 16) });

/** What a row is, in a few words, so that a run's shape reads at a glance. */
export const shape = (rows: readonly ThreadRow[]): string[] =>
  rows.map(({ content }) => {
    if (content.is === "fold") {
      const failed = failedCount(content.fold);
      const said = `fold(${content.fold.lines.length}) ${foldWords(content.fold)}`;
      return failed > 0 ? `${said} \u00b7 ${failed} failed` : said;
    }
    if (content.is === "line") return `line ${content.line.fields.title}`;
    return content.is;
  });
