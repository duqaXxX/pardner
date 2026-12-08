/**
 * What `link:channels` carries (P1 design 3.2), folded from the package's effects: the creation in
 * progress, each channel's outbox, the last refused creation and the channels the link stopped
 * sending in. The frozen app's `PairingController` kept it so.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type { AppEffect, OutboxView } from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { ChannelsState, OutboxItem } from "../host-interface.ts";
import { hostRef } from "./host-values.ts";

/** The effects the fold reads. */
export type ChannelsEffect = Extract<
  AppEffect,
  { do: "outbox" | "creating" | "channel-refused" | "channel-fault" | "channel-fault-dropped" }
>;

/** The name of the app's own channel for the panels' requests (files and GitHub panels design, section 4). */
const PANELS = "panels";

const empty = (): ChannelsState => ({ outboxes: {}, faulted: [], undelivered: {} });

const row = (item: OutboxView): OutboxItem => ({
  name: toHex(item.name),
  kind: item.kind,
  to: item.to && toHex(item.to),
  re: item.re && hostRef(item.re),
  thread: item.thread && hostRef(item.thread),
  content: item.content,
  state: item.state,
  files: item.files.map(({ name, type }) => ({ name, type })),
  sent: item.sent,
  size: item.size,
});

/** `map` with `key` holding `items`, or without it when there are none. */
function holding(map: Record<string, OutboxItem[]>, key: string, items: OutboxItem[]) {
  const { [key]: _, ...rest } = map;
  return items.length > 0 ? { ...rest, [key]: items } : rest;
}

/** The state of one pairing's channels. Each change makes a new `state`: one given out stays as it was. */
export class ChannelsBoard {
  state: ChannelsState = empty();
  /** The creations that are the app's own: neither their row nor their refusal shows. */
  #quiet = new Set<string>();

  /** Marks a creation as the app's own, before its effects are taken. */
  quiet(channel: Bytes): void {
    this.#quiet.add(toHex(channel));
  }

  take(effect: ChannelsEffect): void {
    const channel = effect.channel && toHex(effect.channel);
    if (effect.do === "creating") {
      this.#creating(channel, effect.name);
      return;
    }
    const id = channel as string; // only `creating` has none
    if (effect.do === "outbox") this.#outbox(id, effect.items.map(row));
    else if (effect.do === "channel-refused") {
      if (!this.#quiet.has(id)) this.#change({ refusal: { channel: id, code: effect.code } });
    } else {
      const others = this.state.faulted.filter((c) => c !== id);
      this.#change({ faulted: effect.do === "channel-fault" ? [...others, id] : others });
    }
  }

  /** The screen took these refused items of `channel`: they are not kept any longer. */
  acknowledge(channel: string, names: readonly string[]): void {
    const kept = this.state.undelivered[channel] ?? [];
    const rest = kept.filter((item) => !names.includes(item.name));
    this.#change({ undelivered: holding(this.state.undelivered, channel, rest) });
  }

  /** The connection ended: what it told is not the next one's, except the refusals not yet taken. */
  stopped(): void {
    this.state = { ...empty(), undelivered: this.state.undelivered };
  }

  #change(fields: Partial<ChannelsState>): void {
    this.state = { ...this.state, ...fields };
  }

  // A new creation clears the last refusal. At a start the link tells a stored creation with its name:
  // one named as the Panels channel was made quietly by the run that stored it, whose mark is gone.
  #creating(channel: string | null, name: string | undefined): void {
    if (channel === null) {
      this.#change({ creating: undefined });
      return;
    }
    if (name === PANELS) this.#quiet.add(channel);
    if (!this.#quiet.has(channel)) this.#change({ creating: channel, refusal: undefined });
  }

  // An `outbox` effect tells a refused item once and the next replaces the list, so a refused one is
  // also kept aside until the screen acknowledges it.
  #outbox(channel: string, items: OutboxItem[]): void {
    const kept = this.state.undelivered[channel] ?? [];
    const known = new Set(kept.map((item) => item.name));
    const refused = items.filter((item) => item.state === "refused" && !known.has(item.name));
    this.#change({
      outboxes: holding(this.state.outboxes, channel, items),
      undelivered: holding(this.state.undelivered, channel, [...kept, ...refused]),
    });
  }
}
