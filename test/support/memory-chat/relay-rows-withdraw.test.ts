/**
 * A request card written below a reply and then withdrawn: the relay tracker keeps the card counted (relay
 * reply-last design, case 10), so the memory chat in relay rows keeps the reply not last too.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OwnerRequest } from "../../../src/chat/seam.ts";
import { memoryChat } from "../memory-chat.ts";

const CLOCK = { sleep: async () => {}, time: () => 1_780_000_000 };

test("relayRows: a withdrawn request card below a reply keeps it not last, as the relay tracker does (case 10)", async () => {
  const chat = memoryChat({ relayRows: true });
  const provider = await chat.build({
    variables: {},
    allowedRoot: "/work",
    scratchDir: "/scratch",
    clock: CLOCK,
    steady: CLOCK,
    core: () => {
      throw new Error("unused");
    },
  });
  const channel = chat.openChannel("work");
  const ref = chat.openThread(channel);
  const thread = provider.thread(ref);
  const reply = thread.openReply(() => {});
  await reply.text("Words");
  assert.equal(reply.last, true);
  const card = await thread.ask("r1", { type: "hold" } as unknown as OwnerRequest, "Waiting");
  assert.equal(reply.last, false, "the card sits below");
  assert.equal(await thread.withdraw(card as string), true);
  assert.equal(reply.last, false, "the relay keeps the withdrawn card counted");
});
