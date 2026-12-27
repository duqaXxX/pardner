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
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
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
  /** The message's name byte, where it is not its position: a whole answer takes the name its parts name. */
  name?: number;
  /** The link's tag of a field message. */
  field?: MessageView["field"];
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

  constructor() {
    this.prompt = this.put(2, ALICE, { text: "go" }, { to: BOT });
    this.put(3, BOT, {}, { re: this.prompt });
  }

  /** One message; `body` undefined is a content this device cannot open. */
  put(kind: number, sender: number, body: object | undefined, options: PutOptions = {}): Ref {
    const at = this.position++;
    const view = messageView({
      kind,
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
      ...(options.field && { field: options.field }),
    });
    this.views.push(view);
    this.state = takeViews(this.state, [view]);
    return [sender, options.name ?? at];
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
  line(title: string, fields: Record<string, unknown> = {}): Ref {
    return this.put(
      1,
      BOT,
      { say: "task", task: task(title, fields) },
      { re: this.prompt, inThread: true },
    );
  }

  /** The edit that gives the line `ref` its newest fields. */
  edit(ref: Ref, title: string, fields: Record<string, unknown> = {}): void {
    this.put(11, BOT, { task: task(title, fields) }, { re: ref, inThread: true });
  }

  typed(text: string, from = ALICE, time?: number): Ref {
    return this.put(2, from, { text }, { to: BOT, inThread: true, ...(time && { time }) });
  }

  /** A text of the bot with a `say`. */
  say(say: string, markdown: string): void {
    this.put(1, BOT, { say, markdown }, { inThread: true });
  }

  /** A text of the bot with no `say`: what its ordinary words are. */
  text(markdown: string): void {
    this.put(1, BOT, { markdown }, { inThread: true });
  }

  /** A whole answer to the opening prompt. */
  answer(markdown = "Done."): void {
    this.put(5, BOT, { markdown }, { re: this.prompt, inThread: true });
  }

  /** A part of an answer named `[BOT, name]`: an idle turn's answer, one per `name`. */
  part(name: number, markdown = "Hello."): void {
    this.put(4, BOT, { markdown }, { re: [BOT, name], inThread: true });
  }

  /** The channel's state as the bot writes it (kind 8), naming `step` as the file the thread writes. */
  channelState(step?: { path: string; at: number }, aside = false): void {
    const [sender, name] = this.prompt;
    this.put(8, BOT, {
      folder: "/work",
      state: "usable",
      defaults: { model: "opus", effort: "high", mode: "normal" },
      working: aside ? [{ sender: hexOf(sender, 32), name: hexOf(name, 16) }] : [],
      ...(step && { steps: [{ sender: hexOf(sender, 32), name: hexOf(name, 16), ...step }] }),
    });
  }

  /** A scheduled run's line, as the bot writes it. */
  run(at = 1_763_999_940_000): void {
    this.put(1, BOT, { say: "run", at, markdown: "Running scheduled task" }, { inThread: true });
  }

  turnEnd(duration = "4s"): void {
    this.say("turn-end", duration);
  }

  /** A message of the thread this device cannot open: it names its thread by `re` alone. */
  unreadable(from = ALICE, re: Ref = this.prompt, kind = 1): void {
    this.put(kind, from, undefined, { re });
  }

  /** The image a call's result held: a text of the bot naming the line, with the file. */
  image(line: Ref): void {
    const file = { blob: filled(7, 32), size: 10, type: "image/png", name: "image-1.png" };
    this.put(1, BOT, { say: "image", line: hexOf(line[1], 16) }, { inThread: true, files: [file] });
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
    const word = this.put(2, ALICE, { text }, { to: BOT });
    this.put(5, BOT, { markdown: "", session: false }, { re: word, thread: word });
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
