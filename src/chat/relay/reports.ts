/**
 * The turns no prompt opened that this process has open (messages design 5): a report, a scheduled run, what is
 * written once a prompt is answered. Each is held from the start queued for it until the item that ends it is
 * queued: the reader closes none of them, and a deletion or a removal ends those of the threads it takes.
 */
import type { TurnEnding } from "../../protocol/bot-reader.ts";
import { head, writeItem } from "../../protocol/items.ts";
import type { Reference } from "../../protocol/messages.ts";
import type { Draft } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { ThreadRef } from "../seam.ts";
import { fromHex, referenceOf, toHex } from "./hex.ts";
import { turnEndDraft } from "./line.ts";
import { TurnTexts } from "./turn-texts.ts";

export interface Report {
  readonly ref: ThreadRef;
  readonly start: Reference;
  readonly texts: TurnTexts;
}

export class Reports {
  #open = new Map<string, Report>(); // by the start's name, in hex
  #ending = new Set<Report>(); // those whose end is being queued, or was refused: they take no more writes
  #cut = new Set<string>(); // the names of the starts of those a deletion took whole
  #self: Bytes;
  #random: Platform["random"];
  #queue: (channel: Bytes, draft: Draft) => Promise<boolean>;

  constructor(
    self: Bytes,
    random: Platform["random"],
    queue: (channel: Bytes, draft: Draft) => Promise<boolean>,
  ) {
    this.#self = self;
    this.#random = random;
    this.#queue = queue;
  }

  /** A turn of `ref`'s thread, opened with its start; `undefined` when the start was not queued, and nothing may name it. */
  async open(ref: ThreadRef): Promise<Report | undefined> {
    const name = this.#random(16);
    const turn = { ref, start: { device: this.#self, name }, texts: new TurnTexts() };
    this.#open.set(toHex(name), turn); // before the await: the start can be read back at once
    const thread = referenceOf(ref.thread);
    const draft = { ...head("started"), name, thread, content: writeItem("started", {}) };
    if (await this.#queue(fromHex(ref.channel), draft)) return turn;
    this.#open.delete(toHex(name));
    return undefined;
  }

  /** Whether the turn started by `start` is one of this process's that has not ended. */
  has(start: Reference): boolean {
    return this.#open.has(toHex(start.name));
  }

  /** Whether `turn` still takes writes. */
  writes(turn: Report): boolean {
    return this.#open.get(toHex(turn.start.name)) === turn && !this.#ending.has(turn);
  }

  /** Those that take writes, of `ref`'s thread alone when one is given, the oldest first. */
  list(ref?: ThreadRef): Report[] {
    return [...this.#open.values()].filter(
      (turn) =>
        !this.#ending.has(turn) &&
        (!ref || (turn.ref.channel === ref.channel && turn.ref.thread === ref.thread)),
    );
  }

  /**
   * Ends `turn`, once: a turn that wrote a text with a message that holds its texts, any other with `ended`. The item's
   * name; `false` when it was not queued, `undefined` when the turn was ended already.
   */
  async end(turn: Report, how?: TurnEnding): Promise<Bytes | false | undefined> {
    if (!this.writes(turn)) return undefined;
    this.#ending.add(turn);
    const end = turnEndDraft(turn.texts.whole, how);
    const name = this.#random(16);
    const thread = referenceOf(turn.ref.thread);
    const draft = { ...end, name, re: turn.start, thread };
    if (!(await this.#queue(fromHex(turn.ref.channel), draft))) return false;
    this.drop(turn);
    return name;
  }

  /** Forgets `turn`, which a deletion takes whole (messages design 8): no end, and nothing more of it. */
  cut(turn: Report): void {
    this.#cut.add(toHex(turn.start.name));
    this.drop(turn);
  }

  /** Whether a deletion took the turn started by `start`. */
  isCut(start: Reference): boolean {
    return this.#cut.has(toHex(start.name));
  }

  /** Forgets `turn`: it takes no more writes. */
  drop(turn: Report): void {
    this.#open.delete(toHex(turn.start.name));
    this.#ending.delete(turn);
  }
}
