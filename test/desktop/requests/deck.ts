/**
 * Channels with alice (the owner) and her bot, built message by message as the link would deliver them and folded by the real reading;
 * times are seconds after `T0`. Synthetic content.
 */
import assert from "node:assert/strict";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  setOwn,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { filled, hexOf, messageView } from "../reading/fixtures.ts";

export const ALICE = 2;
export const BOT = 3;
export const ONE = 0x11;
export const TWO = 0x22;
export const PANELS = 0x33;
export const ONE_ID = hexOf(ONE, 32);
export const TWO_ID = hexOf(TWO, 32);
export const BOT_ID = hexOf(BOT, 32);

export const T0 = 1_700_000_000_000;
export const at = (seconds: number): number => T0 + seconds * 1000;
/** The seconds after `T0` that are `seconds` before now. */
export const ago = (seconds: number): number => (Date.now() - T0) / 1000 - seconds;

/** A reference as `[sender byte, name byte]`. */
export type Ref = [number, number];

/** The key of a reference, as the model keys messages and threads. */
export const keyOf = ([sender, name]: Ref): string =>
  refKey({ device: hexOf(sender, 32), name: hexOf(name, 16) });

export const bash = (command: string) => ({
  type: "permission",
  toolName: "Bash",
  input: { command },
  subject: { key: "command", is: "command", quiet: ["description", "timeout"] },
});
export const shell = (command: string) => ({ type: "shell", command, folder: "/work" });
export const question = (text: string) => ({
  type: "question",
  questions: [{ header: "Pick", text, multiSelect: false, options: [{ label: "A" }] }],
});

interface SendOptions {
  to?: number;
  re?: Ref;
  thread?: Ref;
  name?: number;
  files?: FileView[];
  closes?: boolean;
  /** The link's tag of a field message. */
  field?: MessageView["field"];
}

export class Deck {
  reading: ReadingState = setOwn(
    emptyReading(),
    new Set([hexOf(ALICE, 32)]),
    new Set([hexOf(BOT, 32)]),
  );
  /** The views as the link would deliver them, for a page test that emits them. */
  readonly views: MessageView[] = [];
  #next = 1;
  readonly #positions = new Map<string, number>();
  /** The start of the turn of each prompt, and of the newest turn of each thread, which the bot's items name by `re`. */
  readonly #turns = new Map<string, Ref>();
  readonly #threads = new Map<string, string>();
  /** The starts of the turns a message or an end closed. */
  readonly #closed = new Set<string>();

  /** One message; `body` undefined is a content this device cannot open, a string is the content as it is written. */
  send(
    row: RowName,
    channel: number,
    sender: number,
    body: object | string | undefined,
    seconds: number,
    options: SendOptions = {},
  ): Ref {
    const place = this.#next++;
    assert.ok(place < 256, "a name is one byte");
    const name = options.name ?? place;
    const view = messageView({
      row,
      ...(options.closes !== undefined && { closes: options.closes }),
      sender,
      name,
      position: place,
      time: at(seconds),
      text: body,
      ...(options.to !== undefined && { to: options.to }),
      ...(options.re && { re: options.re }),
      ...(options.thread && { thread: options.thread }),
      ...(options.field && { field: options.field }),
      ...(options.files && { files: options.files }),
    });
    const placed = { ...view, channel: filled(channel, 32) };
    this.views.push(placed);
    this.reading = takeViews(this.reading, [placed]);
    this.#positions.set(keyOf([sender, name]), place);
    if ((row === "closing" || row === "ended") && options.re) this.#closed.add(keyOf(options.re));
    return [sender, name];
  }

  /** The state the owner's app wrote on the thread of `root`. */
  state(root: Ref, channel: number, value: string, seconds: number): void {
    this.send("state", channel, ALICE, { state: value }, seconds, {
      thread: root,
      re: [ALICE, 0xf0],
      field: { slot: "state", senderKind: "app" },
    });
  }

  /** The owner's prompt to the bot: the root of a session, or a later prompt of the thread `thread`. */
  prompt(text: string, channel: number, seconds: number, thread?: Ref): Ref {
    const prompt = this.send("prompt", channel, ALICE, { text }, seconds, {
      to: BOT,
      ...(thread && { thread }),
    });
    if (thread) this.#threads.set(keyOf(prompt), keyOf(thread));
    return prompt;
  }

  #threadKey(prompt: Ref): string {
    return this.#threads.get(keyOf(prompt)) ?? keyOf(prompt);
  }

  /** The start of the turn that answers `prompt`, or of the newest turn of its thread; for one with none, a start that is not held. */
  turn(prompt: Ref): Ref {
    return this.#turns.get(keyOf(prompt)) ?? [BOT, 255 - (prompt[1] % 100)];
  }

  start(prompt: Ref, channel: number, seconds: number): void {
    const turn = this.send("started", channel, BOT, {}, seconds, { re: prompt });
    this.#turns.set(keyOf(prompt), turn);
    this.#turns.set(this.#threadKey(prompt), turn);
  }

  cut(prompt: Ref, channel: number, seconds: number, body: object = { ended: "stopped" }): void {
    const re = this.turn(prompt);
    this.send("ended", channel, BOT, body, seconds, { re });
  }

  notRead(prompt: Ref, channel: number, seconds: number, body: object = {}): void {
    this.send("not-run", channel, BOT, body, seconds, { re: prompt });
  }

  /** The reply of `prompt`'s turn; once that turn is closed, of a turn no prompt opened, since the first end counts. */
  answer(prompt: Ref, root: Ref, channel: number, seconds: number, markdown = "Done."): void {
    let re = this.turn(prompt);
    if (this.#closed.has(keyOf(re)))
      re = this.send("started", channel, BOT, {}, seconds, { thread: root });
    this.send("closing", channel, BOT, { texts: [markdown] }, seconds, { re, thread: root });
  }

  request(request: object, root: Ref, channel: number, seconds: number, title = "Ask"): Ref {
    const re = this.turn(root);
    return this.send("request", channel, BOT, { at: 0, request, title }, seconds, {
      re,
      thread: root,
    });
  }

  /** A line of the thread `root` (a call or a task). */
  line(task: object, root: Ref, channel: number, seconds: number): void {
    const re = this.turn(root);
    this.send("line", channel, BOT, { at: 0, ...task }, seconds, { re, thread: root });
  }

  /** The channel's state as `bot` writes it (kind 8), naming `roots` as the threads it works on aside and `steps` as the files they write. */
  working(
    roots: readonly Ref[],
    channel: number,
    seconds: number,
    bot = BOT,
    steps: readonly { root: Ref; path: string; at: number }[] = [],
  ): Ref {
    return this.send(
      "channel",
      channel,
      bot,
      {
        folder: "/work",
        state: "usable",
        defaults: { model: "opus", effort: "high", mode: "normal" },
        working: roots.map(([sender, name]) => ({
          sender: hexOf(sender, 32),
          name: hexOf(name, 16),
        })),
        ...(steps.length > 0 && {
          steps: steps.map(({ root: [sender, name], path, at }) => ({
            sender: hexOf(sender, 32),
            name: hexOf(name, 16),
            path,
            at,
          })),
        }),
      },
      seconds,
    );
  }

  /** A text of the owner that is no session: what a channel's floor can stand on. */
  floor(channel: number, seconds: number): Ref {
    return this.send("text", channel, ALICE, { markdown: "floor" }, seconds);
  }

  /** The position the message `ref` was delivered at. */
  position(ref: Ref): number {
    const position = this.#positions.get(keyOf(ref));
    assert.ok(position !== undefined, "the message was sent");
    return position;
  }

  /** A session started at `seconds` and answered at `answered`: an ended row. */
  ended(text: string, channel: number, seconds: number, answered: number): Ref {
    const root = this.prompt(text, channel, seconds);
    this.start(root, channel, seconds + 1);
    this.answer(root, root, channel, answered);
    return root;
  }

  /** A session waiting on `request`, opened at `seconds` with the request at `asked`. */
  waiting(text: string, request: object, channel: number, seconds: number, asked: number): Ref {
    const root = this.prompt(text, channel, seconds);
    this.start(root, channel, seconds + 1);
    this.request(request, root, channel, asked);
    return root;
  }

  thread(ref: Ref, channel: number) {
    const thread = this.reading.channels.get(hexOf(channel, 32))?.threads.get(keyOf(ref));
    assert.ok(thread, "the thread is read");
    return thread;
  }
}
