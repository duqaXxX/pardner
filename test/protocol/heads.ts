/** Headers of stubs built by hand, of one person's app (`ALICE`) and its bot (`BOT`), for the tests of what is chosen from them. */
import { idKey } from "../../src/protocol/device-log.ts";
import { head, rowRule } from "../../src/protocol/items.ts";
import type { MessageHeader, Reference } from "../../src/protocol/messages.ts";
import { holding, membersOf, rootBot, rootKey } from "../../src/protocol/paging.ts";
import type { Stub } from "../../src/protocol/reading.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { fill } from "../relay/world.ts";

export const ALICE = fill(1);
export const BOT = fill(2);
// As the app asks it, of these two devices.
export const written = (s: Stub): boolean =>
  !rowRule(s.h, idKey(s.h.sender) === idKey(ALICE) ? "app" : "bot", false);

/** A list of stubs, each at the position it is given in the order of the calls. */
export class Heads {
  list: Stub[] = [];
  add(
    { row, ...h }: Omit<Partial<MessageHeader>, "name"> & { row: RowName; name: number },
    position = this.list.length,
  ): Stub {
    const header = {
      channel: fill(9),
      counter: 1,
      epoch: fill(3),
      sender: ALICE,
      run: fill(4, 16),
      incarnation: fill(5, 16),
      time: 0,
      blobs: [],
      ...head(row),
      ...h,
      name: fill(h.name, 16),
    } as MessageHeader;
    const stub = { position, h: header, header: new Uint8Array(), epochs: 1, length: 1 };
    this.list.push(stub);
    return stub;
  }
  prompt = (name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ row: "prompt", name, to: BOT, ...over });
  bot = (row: RowName, name: number, over: Omit<Partial<MessageHeader>, "name"> = {}) =>
    this.add({ row, name, sender: BOT, ...over });
  /** The bot's turn of `prompt`: its start, named `name`, and the closing that ends it, named one past it. */
  answer = (name: number, prompt: Stub, over: Omit<Partial<MessageHeader>, "name"> = {}) => {
    const start = this.bot("started", name, { re: ref(prompt), ...over });
    this.bot("closing", name + 1, { re: ref(start), ...over });
    return start;
  };
}
export const ref = (s: Stub): Reference => ({ device: s.h.sender, name: s.h.name });

/**
 * The threads open by every header of a channel (messages design 6), by the root's `refKey`, each with its messages: what the
 * records, which hold no header, are checked against. Of several roots of one key the first is the root.
 */
export function openThreads(
  heads: readonly Stub[],
  may: (s: Stub) => boolean,
): Map<string, readonly Stub[]> {
  const holds = holding(heads, may);
  const open = new Map<string, readonly Stub[]>();
  const seen = new Set<string>();
  for (const s of heads) {
    const bot = rootBot(s);
    const key = rootKey(s);
    if (!bot || seen.has(key)) continue;
    seen.add(key);
    const members = membersOf(heads, ref(s));
    if (may(s) && members.some((m) => holds(m, bot))) open.set(key, members);
  }
  return open;
}
