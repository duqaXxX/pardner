/** What a writer of the bot keeps of its own items read back, whatever their number: the newest of each epoch, and the newest there of this run. */

import { idKey } from "../../protocol/device-log.ts";
import type { MessageHeader } from "../../protocol/messages.ts";
import type { Bytes } from "../../protocol/platform.ts";

/** One epoch's: `any` whatever run wrote it, `ofRun` of this run. */
interface Newest<T> {
  any?: { position: number; value: T };
  ofRun?: { position: number; value: T };
}

export class OwnNewest<T> {
  readonly #run: string;
  #epochs = new Map<string, Newest<T>>(); // by channel and epoch

  constructor(run: Bytes) {
    this.#run = idKey(run);
  }

  /** The bot's own item with header `h`, read at `position` and worth `value` to its writer. */
  take(h: Pick<MessageHeader, "channel" | "epoch" | "run">, position: number, value: T): void {
    const kept = this.#epochs.get(at(h.channel, h.epoch)) ?? {};
    this.#epochs.set(at(h.channel, h.epoch), kept);
    const own = { position, value };
    if (!kept.any || position > kept.any.position) kept.any = own;
    if (idKey(h.run) === this.#run && (!kept.ofRun || position > kept.ofRun.position))
      kept.ofRun = own;
  }

  /** The newest in `epoch` of `channel`, and the newest there of this run. */
  of(channel: Bytes, epoch: Bytes): { any: T | undefined; ofRun: T | undefined } {
    const kept = this.#epochs.get(at(channel, epoch));
    return { any: kept?.any?.value, ofRun: kept?.ofRun?.value };
  }

  clear(): void {
    this.#epochs.clear();
  }

  /** How many items are kept: at most two for each channel and epoch, whatever was read. */
  size(): number {
    let n = 0;
    for (const { any, ofRun } of this.#epochs.values())
      n += (any ? 1 : 0) + (ofRun && ofRun !== any ? 1 : 0);
    return n;
  }
}

const at = (channel: Bytes, epoch: Bytes) => `${idKey(channel)}${idKey(epoch)}`;
