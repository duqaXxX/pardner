/** `ThreadChat.share` of the relay chat (design G 3.4): a file row written through `queueFile`. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { ChatError } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { platform } from "../../relay/support.ts";
import { inertOrder } from "./inert-order.ts";
import { looseTurns } from "./loose-turns.ts";

const self = new Uint8Array(32).fill(7);
const ref = { channel: "01".repeat(32), thread: "ab".repeat(32) + "cd".repeat(16) };

function setup(says: "queued" | "too-large" | "refused" | "not-queued", gate?: Promise<void>) {
  const drafts: Draft[] = [];
  const outbox = {
    queueFile: async (_: unknown, draft: Draft) => {
      await gate;
      drafts.push(draft);
      return says;
    },
  } as unknown as Outbox;
  const provider = new RelayProvider(
    self,
    outbox,
    { ...looseTurns(self, platform, outbox) } as unknown as Inbound,
    platform,
    inertOrder(self),
  );
  return { provider, drafts };
}

test("the relay chat declares file upload with a 30 MB limit", () => {
  const { provider } = setup("queued");
  assert.equal(provider.capabilities.fileUpload, true);
  assert.equal(provider.fileLimit, 31_457_280);
});

test("share writes a text with its title and the file and resolves only once it is appended", async () => {
  let open = () => {};
  const { provider, drafts } = setup("queued", new Promise<void>((r) => (open = r)));
  let done = false;
  const shared = provider
    .thread(ref)
    .share?.({ name: "a.ts", title: "src/a.ts", content: new Uint8Array([1, 2, 3]) })
    .then(() => {
      done = true;
    });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false, "not before the append");
  open();
  await shared;
  const [d] = drafts;
  assert.equal(rowOf(d as Draft), "text");
  assert.deepEqual(JSON.parse(d?.content ?? "{}"), { markdown: "", title: "src/a.ts" });
  assert.deepEqual(d?.thread, referenceOf(ref.thread), "the thread is the header's");
  assert.deepEqual([d?.files?.[0]?.name, [...(d?.files?.[0]?.bytes ?? [])]], ["a.ts", [1, 2, 3]]);
});

test("a file the relay does not take fails the share with a reason the owner can read", async () => {
  for (const [says, reason, failure] of [
    ["too-large", "it is too large for the relay", "refused"],
    ["refused", "the relay did not take it", "refused"],
    ["not-queued", "the bot could not send it", "failed"],
  ] as const) {
    const { provider } = setup(says);
    await assert.rejects(
      provider
        .thread(ref)
        .share?.({ name: "a", title: "a", content: new Uint8Array(1) }) as Promise<unknown>,
      (e: ChatError) => e.name === reason && e.failure === failure,
    );
  }
});
