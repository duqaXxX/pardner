/**
 * The bot's pushes to its owner's phones (push design 3 to 5): what a request that waits and a work that ended say, composed by the
 * composer the Mac's page uses, sealed and signed for each phone and handed to the relay with `ring`. What it needs it reads from the
 * sequence, in memory alone: each phone's registration and the shared toggles (kinds 16 and 17 of the person's space, kept until their
 * key arrives) and what heads each thread (the title the bot gave it, the first line of what opened it). As the app, it takes
 * nothing from a device removed before the message's place.
 */

import { doneNoteId, requestNoteId } from "../../notification/note-id.ts";
import { type Composed, composeDone, composeRequest } from "../../notification/notes.ts";
import { readOwnerRequest } from "../../notification/owner-request.ts";
import { bytesEqual, jsonObject, utf8Prefix } from "../../protocol/bytes.ts";
import { activeDevices, idKey } from "../../protocol/device-log.ts";
import { fieldSlot, readField, titleSaid } from "../../protocol/fields.ts";
import { RING_CODE } from "../../protocol/frames.ts";
import { deviceId } from "../../protocol/ids.ts";
import {
  KIND_ARRANGEMENT,
  KIND_DEVICE_NAME,
  KIND_EDIT,
  KIND_PROMPT,
  KIND_TEXT,
  threadBot,
} from "../../protocol/kinds.ts";
import type { Ring } from "../../protocol/link.ts";
import type { Message, Reference } from "../../protocol/messages.ts";
import type { NotifyEvent } from "../../protocol/notify-toggles.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import { Names } from "../../protocol/profile.ts";
import {
  PUSH_NOTE_MAX,
  type PushNote,
  type PushRegistration,
  sealPush,
} from "../../protocol/push.ts";
import { activeAt, type Out, type Reading } from "../../protocol/reading.ts";
import { openingLine } from "../../text.ts";
import { errorName } from "../../values.ts";
import type { ThreadRef } from "../seam.ts";
import { fromHex, idOf, referenceOf, toHex } from "./hex.ts";
import { openByHeader } from "./order.ts";
import type { Outbox } from "./outbox.ts";
import { SIGN } from "./pairing.ts";

/** How long Apple holds a push for a phone it does not reach (push design 5). */
const EXPIRY_MS = 24 * 60 * 60 * 1000;

export interface PushOptions {
  platform: Platform;
  self: Bytes;
  reading: Pick<Reading, "sendable" | "space" | "devices" | "key">;
  outbox: Pick<Outbox, "landed">;
  /** `Connection.ring`. */
  ring: (push: Ring) => Promise<number | "busy" | undefined>;
  /** The folder a channel is bound to, as the bot stores it; `undefined` when it has none. */
  folder: (channel: string) => string | undefined;
  /** Resolves once the inbound side has handled all it has taken that may end the request `name` (`Inbound.settled`). */
  settled: (name: Bytes) => Promise<void>;
  /** Whether the request the bot sent as `name` still waits for an answer (`Inbound.waits`). */
  waits: (name: Bytes) => boolean;
  log: (line: string) => void;
}

/** What the provider tells of what may ring a phone: each names the message the bot queued for it. */
export type PushSink = Pick<Pushes, "request" | "done">;

/** A notification composed for a thread, and what a device calls it. */
type Named = Composed & { id: string; request?: Bytes };

/** What heads a thread, as the app heads it. */
interface Head {
  channel: string; // what a channel's deletion finds it by
  /** Opened by a prompt that mentions this bot: the app takes a thread's title from that bot alone. */
  titles: boolean;
  /** The first line of what opened it, which heads it while it has no title. */
  opening?: string;
  title?: string;
  /** Its `title` field was read, which then alone titles it. */
  field?: true;
}

export class Pushes {
  readonly #o: PushOptions;
  #names = new Names();
  #unopened: { message: Message; position: number }[] = []; // kinds 16 and 17 whose key has not arrived
  readonly #heads = new Map<string, Head>(); // by thread
  // By phone, the registration whose token Apple no longer knows: left alone until the phone writes another, or any message (iPhone push design 15, decision 3).
  readonly #dead = new Map<string, PushRegistration>();
  #resting: (() => void)[] = [];
  #stopped = false;
  #offSaid = false;

  constructor(options: PushOptions) {
    this.#o = options;
  }

  /** Told of each `Out` of the connection. */
  take(out: Out): void {
    if (out.do === "incarnation" && out.changed) {
      // The reading starts again from the start: two sequences have no one order.
      this.#names = new Names();
      this.#unopened = [];
      this.#heads.clear();
    } else if (out.do === "rest") this.#wake();
    else if (out.do === "deletion") this.#forget(out);
    else if (out.do === "message") this.#read(out);
  }

  /** Nothing more is rung: what waits for a rest is dropped. */
  stop(): void {
    this.#stopped = true;
    this.#wake();
  }

  /**
   * A request the bot queued as the message `name` of the thread `ref`, `content` being its kind 9 body and `asked` its
   * title: rings once the relay has the message.
   */
  request(ref: ThreadRef, name: Bytes, content: string, asked: string): void {
    this.#start("waiting", ref, name, () => {
      const request = readOwnerRequest(content);
      const other = request?.is === "hold" ? request.other : undefined;
      return {
        ...composeRequest({
          title: this.#title(ref.thread),
          request,
          asked,
          folder: this.#o.folder(ref.channel),
          atWork: other && this.#title(other.key),
        }),
        id: requestNoteId(ref, idOf({ device: this.#o.self, name })),
        request: name,
      };
    });
  }

  /** The mark of a work's end the bot queued as `name` in `ref`: rings once the relay has it. */
  done(ref: ThreadRef, name: Bytes, durationMs: number | null): void {
    this.#start("done", ref, name, () => ({
      ...composeDone({ title: this.#title(ref.thread), durationMs: durationMs ?? undefined }),
      id: doneNoteId(ref, toHex(name)),
    }));
  }

  #read({ message, place, position }: Extract<Out, { do: "message" }>): void {
    const h = message.header;
    const { platform, self } = this.#o;
    // The app's rule (`Reading`'s `active`), held here: the bot's connection reads a removed device's messages too, for its
    // prompts. What a device wrote while it was active keeps its place, which a later arrangement builds over.
    if (!activeAt(platform, place.log, place.length).has(idKey(h.sender))) return;
    // Its app ran, so it asked iOS for its token: a dead one is tried again.
    this.#dead.delete(idKey(h.sender));
    if (h.kind === KIND_DEVICE_NAME || h.kind === KIND_ARRANGEMENT) {
      // Seen whether it opens or not: an arrangement that waits for its key stops every push.
      this.#names.see(position, h);
      if (!this.#take(message, position)) this.#unopened.push({ message, position });
    } else if (!h.thread) this.#opening(message);
    else if (bytesEqual(h.sender, self)) this.#titled(message, h.thread);
  }

  /** Keeps the first line of what a message with no thread opens: a prompt's words, or a text's as last written. */
  #opening(message: Message): void {
    const h = message.header;
    if (h.kind !== KIND_PROMPT && h.kind !== KIND_TEXT && h.kind !== KIND_EDIT) return;
    const bot = threadBot(h);
    // A prompt to another bot opens that bot's thread: nothing of it is kept.
    if (bot && !bytesEqual(bot, this.#o.self)) return;
    const rewritten = h.kind === KIND_EDIT ? h.re : undefined;
    const root = idOf(rewritten ?? { device: h.sender, name: h.name });
    let head = this.#heads.get(root);
    if (!head) {
      // An edit of what opened no thread adds nothing.
      if (rewritten) return;
      head = { channel: toHex(h.channel), titles: bot !== undefined };
      this.#heads.set(root, head);
    }
    const body = this.#open(message);
    const content = body?.ok ? jsonObject(body.value.content) : undefined;
    const text = h.kind === KIND_PROMPT ? content?.text : content?.markdown;
    if (typeof text !== "string") return;
    // Past a note's room it is cut anyway. A copy of its own: a slice would keep the whole message alive as long as it is kept.
    const { utf8Encode, utf8Decode } = this.#o.platform;
    const line = utf8Decode(utf8Encode(utf8Prefix(openingLine(text), PUSH_NOTE_MAX)));
    if (line.ok) head.opening = line.value;
  }

  /** Keeps the title the bot gave `thread`, read as the app reads it: its `title` field, else its text that says one. */
  #titled(message: Message, thread: Reference): void {
    const head = this.#heads.get(idOf(thread));
    if (!head?.titles) return;
    const h = message.header;
    const field = fieldSlot(this.#o.platform, h) === "title";
    if (!field && (h.kind !== KIND_TEXT || head.field)) return;
    const body = this.#open(message);
    if (!body?.ok) return;
    if (field) {
      const read = readField("title", body.value.content);
      if (!read.ok || read.value.slot !== "title") return;
      head.field = true;
      head.title = read.value.title; // an emptied one leaves the thread headed by what opened it
    } else {
      const content = jsonObject(body.value.content);
      const title = content && titleSaid(content);
      if (title) head.title = title;
    }
  }

  /** What a deletion covers heads nothing any more: each thread it names, or every one of its channel. */
  #forget({ channel, deletion }: Extract<Out, { do: "deletion" }>): void {
    for (const target of deletion.targets) this.#heads.delete(idOf(target));
    if (deletion.scope !== "channel") return;
    const gone = toHex(channel);
    for (const [root, head] of this.#heads) if (head.channel === gone) this.#heads.delete(root);
  }

  /** The body of `message`, `undefined` while the key of its epoch is not held. */
  #open(message: Message) {
    return openByHeader(this.#o.platform, this.#o.reading, message);
  }

  /** Gives a name message's body to `Names`; false while its key is not held. */
  #take(message: Message, position: number): boolean {
    const body = this.#open(message);
    if (body) this.#names.takeOpened(position, message.header, body);
    return body !== undefined;
  }

  #title(thread: string): string {
    const head = this.#heads.get(thread);
    return head?.title || head?.opening || "";
  }

  /**
   * The phones to ring for `what`, as the sequence stands now: the owner's active devices that registered, one for each token,
   * the one written last (a phone paired again keeps its token), but those Apple no longer knows. None for a toggle the owner
   * turned off, or one whose arrangement waits for its key.
   */
  #targets(what: NotifyEvent): { phone: Bytes; to: PushRegistration }[] {
    const { platform, reading } = this.#o;
    const space = reading.space();
    if (!space) return [];
    // A history seal may have brought a key since.
    this.#unopened = this.#unopened.filter((u) => !this.#take(u.message, u.position));
    if (!this.#names.rings(space, what)) return [];
    const byToken = new Map<string, { phone: Bytes; to: PushRegistration; at: number }>();
    for (const d of activeDevices(platform, reading.devices).values()) {
      const phone = deviceId(platform, d.signing, d.receiving);
      const to = this.#names.push(space, phone);
      if (!to) continue;
      const at = this.#names.pushedAt(space, phone) as number;
      const token = toHex(to.token);
      if (at > (byToken.get(token)?.at ?? -1)) byToken.set(token, { phone, to, at });
    }
    return [...byToken.values()].filter((t) => this.#dead.get(idKey(t.phone)) !== t.to);
  }

  #start(what: NotifyEvent, ref: ThreadRef, name: Bytes, compose: () => Named): void {
    void this.#ring(what, ref, name, compose).catch((error: unknown) =>
      this.#o.log(`relay: a push was not sent: ${errorName(error)}`),
    );
  }

  async #ring(what: NotifyEvent, ref: ThreadRef, name: Bytes, compose: () => Named): Promise<void> {
    // After the relay has the message, so that the app a tap opens finds it.
    if (!(await this.#o.outbox.landed([name]))) return;
    // At rest, so that what the owner set while the bot was away is read first.
    const thread = referenceOf(ref.thread);
    if (!(await this.#rest()) || !thread) return;
    const note = compose();
    const draft: PushNote = {
      channel: fromHex(ref.channel),
      thread,
      request: note.request,
      title: note.title,
      chip: note.chip ?? "",
      body: note.body,
    };
    const collapse = this.#o.platform.sha256(this.#o.platform.utf8Encode(note.id));
    await Promise.all(
      this.#targets(what).map(({ phone }) => this.#ringPhone(what, phone, draft, collapse)),
    );
  }

  async #ringPhone(
    what: NotifyEvent,
    phone: Bytes,
    draft: PushNote,
    collapse: Bytes,
  ): Promise<void> {
    const { platform, self, ring, log } = this.#o;
    // Asked again only when nothing was sent, and judged again then: the rest may bring a removal, a toggle or an answer.
    while (await this.#rest()) {
      const { request } = draft;
      if (request) {
        // A reply already read ends the request only once the inbound side has handled it, and it may refuse it.
        await this.#o.settled(request);
        if (!this.#o.waits(request)) return;
        // The wait may have outlived the rest, or the bot: the phones are chosen at a rest, never between two.
        if (this.#stopped || !this.#o.reading.sendable) continue;
      }
      const to = this.#targets(what).find((t) => bytesEqual(t.phone, phone))?.to;
      if (!to) return;
      const sealed = sealPush(
        platform,
        { id: self, sign: SIGN },
        { id: phone, key: to.key },
        draft,
      );
      if (!sealed.ok) return log(`relay: a push could not be sealed (${sealed.error})`);
      const { token, environment, topic } = to;
      const code = await ring({
        token,
        environment,
        topic,
        collapse,
        expiry: Math.floor(platform.now()) + EXPIRY_MS,
        envelope: sealed.value,
      });
      if (code !== "busy") return this.#answered(code, phone, to);
    }
  }

  // Never a token or an envelope in a line.
  #answered(code: number | undefined, phone: Bytes, to: PushRegistration): void {
    if (code === 0) return;
    if (code === RING_CODE.off) {
      if (!this.#offSaid)
        this.#o.log("relay: it holds no APNs key and sends no push (pardner relay push-key)");
      this.#offSaid = true;
    } else if (code === RING_CODE.dead) {
      this.#dead.set(idKey(phone), to);
      this.#o.log(
        "relay: Apple no longer knows a phone's push token, it is not rung until the phone writes again",
      );
    } else
      this.#o.log(
        `relay: a push was not sent: ${code === RING_CODE.failed ? "it failed" : "no answer"}`,
      );
  }

  /** Waits until the reading is at rest; false once stopped. */
  async #rest(): Promise<boolean> {
    while (!this.#stopped && !this.#o.reading.sendable)
      await new Promise<void>((resolve) => this.#resting.push(resolve));
    return !this.#stopped;
  }

  #wake(): void {
    for (const resolve of this.#resting.splice(0)) resolve();
  }
}
