/**
 * What `channels.ts` hangs on the pairing (P1 design 3.2): the connection's channel effects become
 * `link:channels` as they are heard, a stop keeps the refusals not yet taken, an erase keeps nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelsState } from "../../../desktop/host-interface.ts";
import { createChannels } from "../../../desktop/link/channels.ts";
import type { RelayEvent } from "../../../desktop/link/connection.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import type { LinkHooks, PairingCore } from "../../../desktop/link/pairing.ts";
import type { ToMain } from "../../../desktop/link-wire.ts";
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
  const refused = { name: filled(2, 16), kind: 1, content: "{}", state: "refused", files: [] };
  hooks?.heard?.({ do: "channel-fault", channel } as RelayEvent);
  hooks?.heard?.({ do: "outbox", channel, items: [refused] } as unknown as RelayEvent);
  hooks?.heard?.({ do: "loaded" } as RelayEvent);
  assert.equal(said.length, 2);
  assert.deepEqual(said[1]?.faulted, [hexOf(1, 32)]);
  assert.equal(said[1]?.outboxes[hexOf(1, 32)]?.length, 1);
  hooks?.stopped?.();
  assert.deepEqual(said[2]?.faulted, []);
  assert.equal(said[2]?.undelivered[hexOf(1, 32)]?.length, 1, "a refusal not taken stays");
  void hooks?.erasing?.();
  assert.deepEqual(said[3], { outboxes: {}, faulted: [], undelivered: {} });
});
