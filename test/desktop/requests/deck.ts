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

  /** One message; `body` undefined is a content this device cannot open, a string is the content as it is written. A thread is named in the header and in the content. */
  send(
    kind: number,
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
      kind,
      sender,
      name,
      position: place,
      time: at(seconds),
      text:
        typeof body === "string"
          ? body
          : body && { ...(options.thread && { thread: keyOf(options.thread) }), ...body },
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
    return [sender, name];
  }

  /** The state the owner's app wrote on the thread of `root`. */
  state(root: Ref, channel: number, value: string, seconds: number): void {
    this.send(11, channel, ALICE, { state: value }, seconds, {
      thread: root,
      re: [ALICE, 0xf0],
      field: { slot: "state", senderKind: "app" },
    });
  }

  /** The owner's prompt to the bot: the root of a session, or a later prompt of the thread `thread`. */
  prompt(text: string, channel: number, seconds: number, thread?: Ref): Ref {
    return this.send(2, channel, ALICE, { text }, seconds, { to: BOT, ...(thread && { thread }) });
  }

  start(prompt: Ref, channel: number, seconds: number): void {
    this.send(3, channel, BOT, {}, seconds, { re: prompt });
  }

  cut(prompt: Ref, channel: number, seconds: number, body: object = {}): void {
    this.send(6, channel, BOT, body, seconds, { re: prompt });
  }

  notRead(prompt: Ref, channel: number, seconds: number, body: object = {}): void {
    this.send(7, channel, BOT, body, seconds, { re: prompt });
  }

  answer(prompt: Ref, root: Ref, channel: number, seconds: number, markdown = "Done."): void {
    this.send(5, channel, BOT, { markdown }, seconds, { re: prompt, thread: root });
  }

  request(request: object, root: Ref, channel: number, seconds: number): Ref {
    return this.send(9, channel, BOT, { request, title: "Ask" }, seconds, {
      re: root,
      thread: root,
    });
  }

  /** A line of the thread `root` (a call or a task). */
  line(task: object, root: Ref, channel: number, seconds: number): void {
    this.send(1, channel, BOT, { say: "task", task }, seconds, { re: root, thread: root });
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
      8,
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
    return this.send(1, channel, ALICE, { markdown: "floor" }, seconds);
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
