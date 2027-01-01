/**
 * What `channels.ts` hangs on the pairing (P1 design 3.2): the connection's channel effects become
 * `link:channels` as they are heard, a stop keeps the refusals not yet taken, an erase keeps nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelsState } from "../../../app/host-interface.ts";
import { createChannels } from "../../../app/link/channels.ts";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { Hub } from "../../../app/link/hub.ts";
import type { LinkHooks, PairingCore } from "../../../app/link/pairing.ts";
import type { ToMain } from "../../../app/link-wire.ts";
import { filled, hexOf } from "../reading/fixtures.ts";

test("the channel effects are published as they are heard, and an erase empties them", () => {
  const said: ChannelsState[] = [];
  const hub = new Hub((message: ToMain) => {
    if (message.is === "event") said.push(message.payload as ChannelsState);
  });
  let hooks: LinkHooks | undefined;
  createChannels({
    env: { hub },
    use: (added: LinkHooks) => {
      hooks = added;
    },
  } as unknown as PairingCore);
  const channel = filled(1, 32);
  const refused = { name: filled(2, 16), content: "{}", state: "refused", files: [] };
  hooks?.heard?.({ do: "outbox", channel, items: [refused] } as unknown as RelayEvent);
  hooks?.heard?.({ do: "loaded" } as RelayEvent);
  assert.equal(said.length, 1);
  assert.equal(said[0]?.outboxes[hexOf(1, 32)]?.length, 1);
  hooks?.stopped?.();
  assert.equal(said[1]?.undelivered[hexOf(1, 32)]?.length, 1, "a refusal not taken stays");
  const delivered = (name: Uint8Array) =>
    hooks?.heard?.({ do: "delivered", views: [{ do: "message", channel, name }] } as never);
  delivered(filled(3, 16));
  assert.equal(said.length, 2, "nothing is told for a message nobody waits for");
  delivered(refused.name);
  assert.deepEqual(said[2]?.undelivered, {}, "read back all the same: delivered");
  void hooks?.erasing?.();
  assert.deepEqual(said[3], { outboxes: {}, unreadable: [], undelivered: {} });
});

test("a channel the link could not read is published whole, and its log word is written once, when the list gains a channel", () => {
  const lines: string[] = [];
  const said: ChannelsState[] = [];
  const hub = new Hub((message: ToMain) => {
    if (message.is === "event") said.push(message.payload as ChannelsState);
  });
  let hooks: LinkHooks | undefined;
  createChannels({
    env: { hub, host: { log: (word: string) => lines.push(word) } },
    use: (added: LinkHooks) => {
      hooks = added;
    },
  } as unknown as PairingCore);
  const [one, two] = [filled(1, 32), filled(2, 32)];
  const tell = (...channels: Uint8Array[]) =>
    hooks?.heard?.({ do: "channels-unreadable", channels } as RelayEvent);
  tell(one);
  assert.deepEqual(said.at(-1)?.unreadable, [hexOf(1, 32)]);
  assert.deepEqual(lines, ["channel-unreadable"]);
  tell(one, two);
  assert.equal(lines.length, 2, "a second channel is a gain");
  tell(two);
  tell();
  assert.deepEqual(said.at(-1)?.unreadable, []);
  assert.equal(lines.length, 2, "a list that loses a channel writes nothing");
  tell(one);
  assert.equal(lines.length, 3, "a channel back after it was gone is a gain");
  hooks?.stopped?.();
  assert.deepEqual(said.at(-1)?.unreadable, [], "a connection that ended leaves none");
});
