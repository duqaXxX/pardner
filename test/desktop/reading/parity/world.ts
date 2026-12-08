/**
 * The cases of the parity oracle, written as the Swift tests write them (`World` of `ConversationTests.swift`): a channel with alice (the owner)
 * and her bot, and the views the link would deliver for them, typed as the protocol's `MessageView` and `DeletionView` so that a drift of their
 * shape fails `tsc`. A world keeps the steps it was given: they are the case's JSON, which both the Swift recorder and the page's fold read.
 */

import {
  fromHex,
  type Hex,
  type Ref,
  toHex,
} from "../../../../desktop/pages/shared/reading/ids.ts";
import type { ReadingState } from "../../../../desktop/pages/shared/reading/reading.ts";
import type { Thread } from "../../../../desktop/pages/shared/reading/thread.ts";
import type { DeletionView, MessageView } from "../../../../src/protocol/index.ts";
import { filled, hexOf } from "../fixtures.ts";

export const ALICE = 2;
export const BOT = 3;

/** A byte string in a case's JSON. */
const HEX_KEY = "$hex";

/** The effects of the link a step may hand the model, by the function of `ReadingModel` that takes each. */
export type EventName = "names" | "arrangement" | "profile" | "usage" | "profile-write" | "dropped";

/**
 * One step of a case: the views of one `deliver` (a batch), the person's own devices and bots (`setOwn`), an effect of the link, or the display
 * names and avatars the pairing store holds.
 */
export type Step =
  | { views: unknown[] }
  | { own: Hex[]; ownBots: Hex[] }
  | { event: EventName; value: unknown }
  | { botNames: Record<Hex, string> }
  | { botAvatars: Record<Hex, unknown> };

export interface Case {
  /** The file's name, and the name of what it records. */
  name: string;
  /** The Swift tests the case is made from, `Class.testName`. */
  from: string[];
  steps: Step[];
}

/** A value as the case file writes it: a byte string is `{ "$hex": "..." }`. */
export function toJson(value: unknown): unknown {
  if (value instanceof Uint8Array) return { [HEX_KEY]: toHex(value) };
  if (Array.isArray(value)) return value.map(toJson);
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, field]) => field !== undefined)
        .map(([name, field]) => [name, toJson(field)]),
    );
  return value;
}

/** A value of a case file as the link delivers it: the inverse of `toJson`. */
export function fromJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromJson);
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value);
    const [only] = entries;
    if (entries.length === 1 && only?.[0] === HEX_KEY && typeof only[1] === "string")
      return fromHex(only[1]);
    return Object.fromEntries(entries.map(([name, field]) => [name, fromJson(field)]));
  }
  return value;
}

const reference = ({ device, name }: Ref) => ({ device: fromHex(device), name: fromHex(name) });

/** The reference of `sender`'s message `name`: both as `deliver` returned them. */
export const refOfBytes = (sender: number, name: number): Ref => ({
  device: hexOf(sender, 32),
  name: hexOf(name, 16),
});

/** The header's `thread` of a body that writes `"thread": <hex of the root>` (`headerThread`): a text that is no reference gives none. */
function headerThread(json: Record<string, unknown> | undefined): Ref | undefined {
  const id = json?.thread;
  if (typeof id !== "string" || !/^[0-9a-f]{96}$/.test(id)) return undefined;
  return { device: id.slice(0, 64), name: id.slice(64) };
}

export interface Delivery {
  kind: number;
  /** The sender, as the byte its 32 bytes repeat. */
  from: number;
  /** The content as an object, written as JSON; `null` for a body that did not open. */
  json: Record<string, unknown> | null;
  /** The bot the message goes to, as a byte. */
  to?: number;
  re?: Ref;
  /** The header's thread, for a body that names none (one that did not open). */
  thread?: Ref;
  again?: boolean;
  /** The position, when not the next one. */
  at?: number;
  /** The name, as hex, when not the position's. */
  name?: Hex;
  time?: number;
  files?: MessageView["files"];
}

/** What a world's steps are folded with as they are taken (`ReadingFold`): the scenarios' assertions read the page's model through it. */
export interface Fold {
  apply(step: Step): void;
  /** The thread the case's first opening message made. */
  readonly thread: Thread;
  readonly state: ReadingState;
}

export class World {
  readonly fold: Fold;

  constructor(fold: Fold) {
    this.fold = fold;
  }

  /** The page's thread after the steps taken so far. */
  get t(): Thread {
    return this.fold.thread;
  }

  /** The page's model after the steps taken so far. */
  get model(): ReadingState {
    return this.fold.state;
  }

  readonly channel = filled(1, 32);
  readonly channelHex = hexOf(1, 32);
  position = 10;
  readonly steps: Step[] = [];
  #devices: Hex[] = [];
  #bots: Hex[] = [];

  /** The view of one message, as `deliver` would hand it, without taking it. */
  view(d: Delivery, place = this.position): MessageView {
    const name = d.name === undefined ? filled(place % 256, 16) : fromHex(d.name);
    const thread = d.thread ?? (d.json ? headerThread(d.json) : undefined);
    return {
      do: "message",
      position: place,
      channel: this.channel,
      sender: filled(d.from, 32),
      name,
      epoch: filled(9, 32),
      time: d.time ?? 1_700_000_000_000 + place * 1000,
      kind: d.kind,
      blobs: [],
      again: d.again ?? false,
      ...(d.to !== undefined && { to: filled(d.to, 32) }),
      ...(d.re && { re: reference(d.re) }),
      ...(thread && { thread: reference(thread) }),
      ...(d.json && { files: d.files ?? [], text: JSON.stringify(d.json) }),
    };
  }

  /** The link's `deletion` view: the channel, its scope and the messages a screen may hold that it covers. */
  deletion(covered: Ref[], scope: DeletionView["scope"] = "messages"): DeletionView {
    return { do: "deletion", channel: this.channel, scope, covered: covered.map(reference) };
  }

  /** One `deliver` of the link: a batch of views, in order. */
  take(...views: (MessageView | DeletionView)[]): void {
    this.#step({ views: views.map(toJson) });
  }

  /** One batch of views of any shape: what the link may hand the model and the model must skip. */
  raw(...views: unknown[]): void {
    this.#step({ views: views.map(toJson) });
  }

  /** One message delivered, as the Swift tests' `deliver`: the next position unless `at` says one. */
  deliver(d: Delivery): Ref {
    const place = d.at ?? this.position;
    if (d.at === undefined) this.position += 1;
    const view = this.view(d, place);
    this.take(view);
    return { device: toHex(view.sender), name: toHex(view.name) };
  }

  /** The person's own devices changed (`setOwnDevices`): the bots stay as they were. */
  setOwnDevices(ids: number[]): void {
    this.#devices = ids.map((id) => hexOf(id, 32));
    this.#step({ own: this.#devices, ownBots: this.#bots });
  }

  /** The person's own bots changed (`setOwnBots`): the devices stay as they were. */
  setOwnBots(ids: number[]): void {
    this.#bots = ids.map((id) => hexOf(id, 32));
    this.#step({ own: this.#devices, ownBots: this.#bots });
  }

  /** An effect of the link, as the link tells it (`value` is the whole effect, with its `do`). */
  event(event: EventName, value: unknown): void {
    this.#step({ event, value: toJson(value) });
  }

  /** The display names the pairing store holds, by bot. */
  setBotNames(botNames: Record<Hex, string>): void {
    this.#step({ botNames });
  }

  /** The avatars the pairing store holds, by bot. */
  setBotAvatars(botAvatars: Record<Hex, Uint8Array>): void {
    this.#step({ botAvatars: toJson(botAvatars) as Record<Hex, unknown> });
  }

  #step(step: Step): void {
    this.steps.push(step);
    this.fold.apply(step);
  }
}
